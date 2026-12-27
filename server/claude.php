<?php
/**
 * Trip Board — Claude에게 묻는 한 가지 방법 (M58).
 *
 * `ai.php`(한 번 묻고 한 번 받는 추천·장소 찾기)와 `chat.php`(흘러오는 대화)가
 * 함께 쓴다. 키는 `config.php`에만 있고 브라우저로 내려가지 않는다 — 이 파일이
 * 있는 이유의 절반이다. 나머지 절반은 공용 키의 퓨즈다: 분당·하루 횟수와 동시에
 * 도는 수를 여기서 막는다.
 *
 * 지도는 여기를 지나지 않는다. 구글 지도는 구글의 키로 브라우저가 직접 부른다.
 *
 * 이 파일은 함수만 정의한다. SDK는 정말로 물을 때만 읽는다.
 */

declare(strict_types=1);

use Anthropic\Client;
use Anthropic\Core\Exceptions\APIConnectionException;
use Anthropic\Core\Exceptions\APIStatusException;
use Anthropic\Lib\Streaming\MessageAccumulator;
use GuzzleHttp\Psr7\FnStream;

const AI_MODEL = 'claude-opus-5-6';

/** 여행 질문에는 빠른 쪽이 낫다. 어려운 추론이 아니라 찾아보고 정리하는 일이다. */
const AI_EFFORT = 'low';

/** 생각과 답을 합친 상한. 화면에는 짧은 답만 나오지만 생각도 여기서 나간다. */
const AI_MAX_TOKENS = 8000;

/**
 * 모델을 한 번 부를 때 허락하는 웹 검색 수. 검색은 토큰과 별도로 돈이 든다.
 *
 * 이어 쓰는 동안(아래 {@see AI_MAX_ROUNDS}) 남은 수로 줄여 보내지 않는다. 도구의
 * 정의가 바뀌면 API가 앞의 생각을 받아 주지 않아 답이 통째로 실패한다. 하루의
 * 총량은 {@see tb_ai_count}가 지킨다.
 */
const AI_MAX_SEARCHES = 5;

/** 한 질문이 모델과 주고받는 횟수의 상한 (검색이 길어져 쉬어 가는 것 + 카드). */
const AI_MAX_ROUNDS = 6;

/** 한 여행이 1분에 물을 수 있는 수 — 폭주한 화면 하나가 하루치를 태우지 않게. */
const AI_PER_MINUTE = 20;

/** 한 여행이 하루에 물을 수 있는 수. `config.php`의 `AI_DAILY_LIMIT`이 바꾼다. */
const AI_PER_DAY = 200;

/** 서버 전체에서 동시에 쓰는 답의 수. 하나가 Apache 자리 하나를 몇십 초 쓴다. */
const AI_MAX_PARALLEL = 6;

const AI_BASE_URL = 'https://api.anthropic.com';

/** 사람에게 그대로 보일 한 문장을 든 실패. */
final class TbAiFailed extends Exception
{
}

/** 사람이 「멈추기」를 눌렀거나 시간이 다 됐다. 여기까지 쓴 글은 살린다. */
final class TbAiStopped extends Exception
{
}

function tb_ai_key(array $config): string
{
    return trim((string) ($config['ANTHROPIC_API_KEY'] ?? ''));
}

/**
 * 이 질문을 세고, 한도를 넘었으면 429로 끝낸다.
 *
 * 세지 못하면(디스크가 찼다) 통과시킨다 — 퓨즈가 고장 나서 기능이 꺼지는 것보다
 * 낫고, 진짜 상한은 Claude Console의 사용 한도다.
 */
function tb_ai_count(array $config, string $sessionDir): void
{
    if (!is_dir($sessionDir) && !@mkdir($sessionDir, 0770, true) && !is_dir($sessionDir)) {
        return;
    }
    $handle = @fopen($sessionDir . '/ai-rate.json', 'c+');
    if ($handle === false) {
        return;
    }
    flock($handle, LOCK_EX);
    $seen   = json_decode((string) stream_get_contents($handle), true);
    $minute = date('Ymd-Hi');
    $day    = date('Ymd');
    $inMinute = ($seen['minute'] ?? '') === $minute ? (int) ($seen['inMinute'] ?? 0) : 0;
    $inDay    = ($seen['day'] ?? '') === $day ? (int) ($seen['inDay'] ?? 0) : 0;
    $perDay   = max(0, (int) ($config['AI_DAILY_LIMIT'] ?? AI_PER_DAY));

    $refusal = null;
    if ($inDay >= $perDay) {
        $refusal = '오늘 쓸 수 있는 AI 횟수를 다 썼어요. 내일 다시 물어봐 주세요.';
    } elseif ($inMinute >= AI_PER_MINUTE) {
        $refusal = 'AI에게 너무 빨리 묻고 있어요. 1분 뒤에 다시 시도해 주세요.';
    } else {
        rewind($handle);
        ftruncate($handle, 0);
        fwrite($handle, (string) json_encode([
            'minute' => $minute, 'inMinute' => $inMinute + 1,
            'day'    => $day,    'inDay'    => $inDay + 1,
        ]));
    }
    fclose($handle);
    if ($refusal !== null) {
        tb_stop(429, 'rate_limited', $refusal);
    }
}

/** 이 요청의 여행 세션. 도메인이 정하지 않는 서버(M46)는 모두가 보고 있는 것을 따른다. */
function tb_ai_session(array $site, string $dataDir): string
{
    if ($site['session'] !== null) {
        return $site['session'];
    }
    $active = json_decode((string) @file_get_contents($dataDir . '/active.json'), true);
    $id     = is_array($active) && is_string($active['active'] ?? null) ? $active['active'] : '';
    return preg_match(TB_SESSION_PATTERN, $id) === 1 ? $id : 'default';
}

/**
 * 동시에 도는 답의 자리 하나를 잡는다. 돌려준 핸들을 쥐고 있는 동안 자리가
 * 유지되고, 프로세스가 어떻게 끝나든 운영체제가 풀어 준다.
 *
 * @return resource
 */
function tb_ai_slot(string $dataDir)
{
    for ($i = 0; $i < AI_MAX_PARALLEL; $i++) {
        $handle = @fopen($dataDir . '/.ai-slot-' . $i, 'c');
        if ($handle !== false && flock($handle, LOCK_EX | LOCK_NB)) {
            return $handle;
        }
    }
    tb_stop(429, 'rate_limited', '지금 다른 답을 여럿 쓰고 있어요. 잠시 뒤에 다시 물어봐 주세요.');
}

/**
 * 웹 검색 도구. 일행이 한국에서 준비하므로 그 자리를 알려 준다.
 *
 * `direct`: 모델이 결과를 직접 읽게 한다. 기본값은 코드로 걸러 읽는 것이라 토큰은
 * 덜 들지만, 실제 서버에서 출처(`citations`)가 비어 왔다. 이 앱은 출처를 화면에
 * 따로 보여 주므로 그쪽이 먼저다.
 */
function tb_ai_search_tool(): array
{
    return [
        'type'           => 'web_search_20260318',
        'name'           => 'web_search',
        'maxUses'        => AI_MAX_SEARCHES,
        'userLocation'   => ['type' => 'approximate', 'country' => 'KR', 'timezone' => 'Asia/Seoul'],
        'allowedCallers' => ['direct'],
    ];
}

/**
 * 한 질문을 끝까지 묻는다.
 *
 * `$request`: `messages`, 그리고 있으면 `system`·`tools`·`format`(JSON 스키마).
 * `$on(이름, 값)`: `text`(이어 붙일 글)와 `searching`(검색어)이 오는 대로 불린다.
 * `$alive()`: 바이트가 올 때마다 불린다. 멈춰야 하면 {@see TbAiStopped}를 던진다 —
 *   모델이 조용히 생각하거나 검색하는 동안에도 API가 보내는 ping으로 깨어난다.
 * `$tool(이름, 입력)`: 우리 도구가 불렸을 때. 모델에게 돌려줄 한 문장을 답한다.
 *
 * @return array{text:string, last:string, citations:list<array{title:string,uri:string}>, stopped:bool}
 *   `last`는 마지막 글 덩이 — 스키마를 걸었을 때 JSON이 든 곳이다.
 * @throws TbAiFailed
 */
function tb_ai_ask(array $config, array $request, callable $on, callable $alive, ?callable $tool = null): array
{
    // 이미지에서는 웹 루트 밖(/opt), 개발할 때는 `composer install -d server`가 만든 자리.
    foreach (['/opt/trip-board/vendor/autoload.php', __DIR__ . '/vendor/autoload.php'] as $autoload) {
        if (is_file($autoload)) {
            require_once $autoload;
            break;
        }
    }
    if (!class_exists(Client::class)) {
        throw new TbAiFailed('서버에 AI 라이브러리가 없어요. 이미지를 다시 빌드해 주세요.');
    }

    $client = new Client(
        apiKey: tb_ai_key($config),
        baseUrl: (string) ($config['ANTHROPIC_BASE_URL'] ?? AI_BASE_URL),
        requestOptions: ['timeout' => 30.0, 'streamIdleTimeout' => 60.0, 'maxRetries' => 1],
        openTelemetry: false,
    );
    // SDK는 ping을 삼킨다. 본문을 읽는 자리에 끼어들어야 조용한 동안에도 화면에
    // 심장 박동을 보내고 「멈추기」를 알아챌 수 있다.
    $listen = static function ($httpRequest, Closure $next) use ($alive) {
        $response = $next($httpRequest);
        $body     = $response->getBody();
        return $response->withBody(FnStream::decorate($body, [
            'read' => static function (int $length) use ($body, $alive): string {
                $bytes = $body->read($length);
                $alive();
                return $bytes;
            },
        ]));
    };

    $outputConfig = ['effort' => AI_EFFORT];
    if (isset($request['format'])) {
        $outputConfig['format'] = ['type' => 'json_schema', 'schema' => $request['format']];
    }

    $messages  = $request['messages'];
    $container = null;
    $retried   = false;
    $answer    = ['text' => '', 'last' => '', 'citations' => [], 'stopped' => false];

    try {
        for ($round = 1; $round <= AI_MAX_ROUNDS; $round++) {
            $before = $answer;
            $stream = $client->beta->messages->createStream(
                maxTokens: AI_MAX_TOKENS,
                messages: $messages,
                model: AI_MODEL,
                container: $container,
                // 안전 분류기가 거절하면 다른 Claude 모델이 이어받는다. 여행 질문이
                // 잘못 걸렸을 때 빈 답 대신 답이 온다.
                fallbacks: 'default',
                outputConfig: $outputConfig,
                system: $request['system'] ?? null,
                tools: $request['tools'] ?? null,
                betas: ['server-side-fallback-2026-07-01'],
                requestOptions: ['middleware' => [$listen]],
            );

            $whole = MessageAccumulator::forBetaMessages();
            // 검색이나 카드를 사이에 둔 두 글은 이어진 문장이 아니다.
            $gap = $answer['text'] !== '';
            foreach ($stream as $event) {
                $whole->accumulate($event);
                if (is_object($event)) {
                    tb_ai_event($event, $whole, $answer, $gap, $on);
                }
            }
            if (!$whole->isComplete()) {
                throw new TbAiFailed('AI의 답이 중간에 끊겼어요. 다시 물어봐 주세요.');
            }

            $message   = $whole->message();
            $container = $message->container->id ?? $container;

            if ($message->stopReason === 'pause_turn') {
                // 검색이 길어져 쉬어 가는 자리. 받은 것을 그대로 돌려주면 이어 쓴다.
                $messages[] = ['role' => 'assistant', 'content' => $message->content];
                continue;
            }
            if ($message->stopReason === 'tool_use' && $tool !== null) {
                $results = [];
                foreach ($message->content as $block) {
                    if ($block->type === 'tool_use') {
                        $results[] = [
                            'type'      => 'tool_result',
                            'toolUseID' => $block->id,
                            'content'   => $tool($block->name, $block->input),
                        ];
                    }
                }
                $messages[] = ['role' => 'assistant', 'content' => $message->content];
                $messages[] = ['role' => 'user', 'content' => $results];
                continue;
            }
            if ($message->stopReason === 'schema_enforcement_failed') {
                // 약속한 모양을 못 지킨 답은 통째로 버린다. 한 번 더 물으면 대개 된다.
                if ($retried) {
                    throw new TbAiFailed('AI가 답의 모양을 맞추지 못했어요. 다시 물어봐 주세요.');
                }
                $retried = true;
                $answer  = $before;
                continue;
            }
            if ($message->stopReason === 'refusal') {
                throw new TbAiFailed('AI가 이 질문에는 답하지 않았어요. 다르게 물어봐 주세요.');
            }
            if ($message->stopReason === 'max_tokens' && !isset($request['format'])) {
                $answer['text'] .= "\n\n(답이 길어서 여기까지만 썼어요.)";
            }
            return $answer;
        }
        return $answer;
    } catch (TbAiStopped $stopped) {
        $answer['stopped'] = true;
        return $answer;
    } catch (APIStatusException | APIConnectionException $error) {
        throw new TbAiFailed(tb_ai_explain($error), 0, $error);
    } catch (TbAiFailed $failure) {
        throw $failure;
    } catch (Throwable $error) {
        // SDK가 읽지 못한 답(깨진 JSON, 모르는 모양). 여기서 잡지 않으면 화면은
        // 아무 말도 듣지 못하고 질문만 남는다.
        error_log('[ai] ' . get_class($error) . ' ' . $error->getFile() . ':' . $error->getLine());
        throw new TbAiFailed('AI의 답을 읽지 못했어요. 다시 물어봐 주세요.', 0, $error);
    }
}

/** 흘러온 이벤트 하나를 답에 더한다. */
function tb_ai_event(object $event, MessageAccumulator $whole, array &$answer, bool &$gap, callable $on): void
{
    if ($event->type === 'content_block_start') {
        $answer['last'] = $event->contentBlock->type === 'text' ? '' : $answer['last'];
        if (in_array($event->contentBlock->type, ['server_tool_use', 'tool_use'], true)) {
            $gap = $answer['text'] !== '';
        }
    } elseif ($event->type === 'content_block_delta' && $event->delta->type === 'text_delta') {
        $text = $event->delta->text;
        $answer['last'] .= $text;
        if ($gap && trim($text) !== '') {
            $text = "\n\n" . ltrim($text);
            $gap  = false;
        }
        $answer['text'] .= $text;
        $on('text', $text);
    } elseif ($event->type === 'content_block_delta' && $event->delta->type === 'citations_delta') {
        $citation = $event->delta->citation;
        if ($citation->type === 'web_search_result_location') {
            $known = array_column($answer['citations'], 'uri');
            if (!in_array($citation->url, $known, true)) {
                $answer['citations'][] = ['title' => $citation->title ?? $citation->url, 'uri' => $citation->url];
            }
        }
    } elseif ($event->type === 'content_block_stop') {
        $block = $whole->message()->content[$event->index] ?? null;
        if (is_object($block) && $block->type === 'server_tool_use' && $block->name === 'web_search') {
            $on('searching', (string) ($block->input['query'] ?? ''));
        }
    }
}

/**
 * API의 실패를 사람이 할 수 있는 일로 옮긴다. 자세한 것은 서버 로그에 남긴다
 * (질문의 내용은 남기지 않는다).
 */
function tb_ai_explain(Exception $error): string
{
    if (!$error instanceof APIStatusException) {
        error_log('[ai] ' . get_class($error));
        return 'AI 서버에 닿지 못했어요. 잠시 뒤에 다시 물어봐 주세요.';
    }
    $type = (string) ($error->getType() ?? '');
    error_log(sprintf('[ai] %s %s', $type, preg_replace('/\s+/', ' ', mb_substr($error->getMessage(), 0, 600))));
    switch ($type) {
        case 'authentication_error':
            return '서버의 AI 키가 맞지 않아요. config.php의 ANTHROPIC_API_KEY를 확인해 주세요.';
        case 'billing_error':
            return 'AI 사용 금액이 다 됐어요. Claude Console에서 결제를 확인해 주세요.';
        case 'permission_error':
        case 'not_found_error':
            return '이 AI 키로는 쓸 수 없는 모델이에요. Claude Console의 설정을 확인해 주세요.';
        case 'rate_limit_error':
        case 'overloaded_error':
            return 'AI가 지금 붐벼요. 잠시 뒤에 다시 물어봐 주세요.';
        case 'invalid_request_error':
            return stripos($error->getMessage(), 'credit balance') !== false
                ? 'AI 사용 금액이 다 됐어요. Claude Console에서 결제를 확인해 주세요.'
                : 'AI가 요청을 받지 않았어요. 서버 로그를 확인해 주세요.';
        default:
            return 'AI 쪽에 문제가 생겼어요. 잠시 뒤에 다시 물어봐 주세요.';
    }
}
