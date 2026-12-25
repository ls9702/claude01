<?php
/**
 * Trip Board — 한 번 묻고 한 번 받는 AI (M11, M58부터 Claude).
 *
 *     GET  ai.php?ping=1   → {"ok":true,"ai":bool}   키가 있는가. 모델은 부르지 않는다.
 *     POST ai.php          → {"text":string, "json"?:…, "citations":[{title,uri}]}
 *          {kind, prompt, system?, schema?, grounding?}
 *
 * 추천 카드와 장소 찾기가 쓴다. 이어지는 대화는 `chat.php`다.
 *
 * - `schema`: 답을 이 JSON 스키마로 받는다. 풀린 값이 `json`에 온다.
 * - `grounding`: 웹에서 찾아보고 답한다. 출처가 `citations`에 온다. 스키마를 건
 *   답에는 출처가 달리지 않으므로 둘 다 오면 이쪽이 이긴다.
 *
 * 실패는 전부 500이다. 502·504로 답하면 앞의 Cloudflare가 본문을 자기 화면으로
 * 바꿔치기해서 「키가 틀렸어요」 같은 설명이 사라진다.
 */

declare(strict_types=1);

require_once __DIR__ . '/site.php';
require_once __DIR__ . '/claude.php';

/** 요청 본문의 상한. 보드 요약과 스키마가 들어가고도 남는다. */
const MAX_BODY_BYTES = 64 * 1024;

/** 이 안에 답이 없으면 포기한다. Cloudflare는 100초를 기다린다. */
const DEADLINE_SEC = 85;

const KINDS = ['suggest', 'ask'];

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

['config' => $config, 'site' => $site, 'dataDir' => $dataDir] = tb_enter(__DIR__ . '/config.php');

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($method === 'GET' || $method === 'HEAD') {
    if (!isset($_GET['ping'])) {
        tb_stop(400, 'bad_request', 'GET은 ?ping=1만 받아요.');
    }
    echo json_encode(['ok' => true, 'ai' => tb_ai_key($config) !== '']);
    exit;
}
if ($method !== 'POST') {
    header('Allow: GET, POST');
    tb_stop(405, 'method_not_allowed');
}
if (tb_ai_key($config) === '') {
    tb_stop(503, 'ai_disabled', 'config.php에 ANTHROPIC_API_KEY가 없어요.');
}

$body = (string) file_get_contents('php://input', false, null, 0, MAX_BODY_BYTES + 1);
if (strlen($body) > MAX_BODY_BYTES) {
    tb_stop(413, 'payload_too_large');
}
$input = tb_json($body, true);
if (!is_array($input) || !in_array($input['kind'] ?? null, KINDS, true)) {
    tb_stop(400, 'bad_request', 'kind는 suggest/ask 중 하나예요.');
}
$prompt = is_string($input['prompt'] ?? null) ? trim($input['prompt']) : '';
if ($prompt === '') {
    tb_stop(400, 'bad_request', 'prompt가 비어 있어요.');
}
$system    = is_string($input['system'] ?? null) ? trim($input['system']) : '';
$grounding = ($input['grounding'] ?? null) === true;
$schema    = !$grounding && is_array($input['schema'] ?? null) ? $input['schema'] : null;

// 자리를 먼저 잡는다. 자리가 없어 돌려보낸 질문까지 하루치에서 빼지 않게.
$slot = tb_ai_slot($dataDir);
tb_ai_count($config, $dataDir . '/sessions/' . tb_ai_session($site, $dataDir));

$request = ['messages' => [['role' => 'user', 'content' => $prompt]]];
if ($system !== '') {
    $request['system'] = $system;
}
if ($grounding) {
    $request['tools'] = [tb_ai_search_tool()];
}
if ($schema !== null) {
    $request['format'] = $schema;
}

set_time_limit(DEADLINE_SEC + 30);
$deadline = time() + DEADLINE_SEC;
try {
    $answer = tb_ai_ask($config, $request, static function (): void {
    }, static function () use ($deadline): void {
        if (time() >= $deadline) {
            throw new TbAiStopped();
        }
    });
} catch (TbAiFailed $failure) {
    tb_stop(500, 'upstream_error', $failure->getMessage());
}
if ($answer['stopped'] || trim($answer['text']) === '') {
    tb_stop(500, 'upstream_error', 'AI의 답이 너무 오래 걸려 멈췄어요. 다시 시도해 주세요.');
}

$out = ['text' => $answer['text'], 'citations' => $answer['citations']];
if ($schema !== null) {
    // 연관 배열이 아니라 객체로 — 빈 `{}`가 `[]`로 바뀌지 않게.
    $out['json'] = json_decode($answer['last']);
    if ($out['json'] === null) {
        tb_stop(500, 'upstream_error', 'AI의 답을 읽을 수 없었어요. 다시 시도해 주세요.');
    }
}
echo json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
