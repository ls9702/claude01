<?php
/**
 * Trip Board — 어느 도메인으로 들어왔는가, 그리고 들어와도 되는가 (M56).
 *
 * 여섯 endpoint(`data`·`image`·`archive`·`ai`·`chat`·`admin`)가 함께 쓰는 두 가지:
 *
 * 1. **도메인 → 여행 세션.** `config.php`에 `SITES`가 있으면 요청의 Host가
 *    세션을 정한다. `osaka.example.com`은 언제나 오사카이고 `jeju.example.com`은
 *    언제나 제주다 — 두 여행이 같은 순간에 열려 있을 수 있다. M46의 「활성 세션
 *    하나를 모두가 본다」(`active.json`)는 `SITES`가 없을 때만 쓰인다.
 * 2. **틀린 코드의 상한.** 이 서버는 인터넷에 공개되어 있고 문은 코드 하나다.
 *    같은 주소에서 서로 다른 틀린 값이 열 번 오면 15분 동안 문을 닫는다.
 *
 * M46까지 이 백엔드는 「include 없이 파일만 떨어뜨리는」 모양이었다(배포 때 파일
 * 하나가 빠질 수 있어서). 지금은 컨테이너 이미지로 통째 배포되므로 그 이유가
 * 사라졌고, 문지기를 다섯 벌 복사해 두는 쪽이 훨씬 위험하다.
 *
 * 이 파일은 함수만 정의한다 — 주소창에 직접 열어도 아무것도 나오지 않는다.
 */

declare(strict_types=1);

/** 도메인이 가리킬 수 있는 세션 이름 — 다른 파일의 `SESSION_ID_PATTERN`과 같다. */
const TB_SESSION_PATTERN = '/^[a-z0-9][a-z0-9-]{0,31}$/D';

/** 이보다 짧은 접속 코드는 받지 않는다. 공개 주소에서 짧은 코드는 코드가 아니다. */
const TB_MIN_CODE_LEN = 12;

/** 한 주소가 창 하나 동안 낼 수 있는 **서로 다른** 틀린 코드의 수. */
const TB_FAIL_LIMIT = 10;

/** 그 창의 길이(초). 막힌 주소는 창이 지나면 저절로 풀린다. */
const TB_FAIL_WINDOW_SEC = 900;

/** 기억하는 주소의 상한 — 봇넷이 이 파일로 디스크를 채우지 못하게 한다. */
const TB_FAIL_MAX_IPS = 2000;

/**
 * 한 여행에 설 수 있는 사람들 — `src/profile/profile.ts`의 `PROFILE_IDS`와 같다 (M61).
 *
 * 이 id가 카드·코멘트·메모·읽음 기록에 그대로 적힌다. 앞의 둘은 M13부터의 이름이고
 * 바꿀 수 없다. 화면에 뜨는 이름은 세션마다 `profiles.json`이 정한다.
 */
const TB_PROFILE_IDS = ['song', 'hoyabom', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'];

/** 견본에 적혀 있는 값. 저장소가 공개라 누구나 아는 코드다. */
const TB_SAMPLE_PREFIX = 'change-me';

/** JSON 한 덩이로 답하고 끝낸다. 각 파일의 `respond()`가 정의되기 전에도 쓴다. */
function tb_stop(int $status, string $code, string $detail = ''): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    $payload = ['error' => $code];
    if ($detail !== '') {
        $payload['detail'] = $detail;
    }
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

/**
 * 앱이 보낸 JSON을 읽는다.
 *
 * 글을 글자 수로 자르다 이모지가 반쪽(`"\ud83d"`)만 남는 일이 있다. PHP는 그 한
 * 글자 때문에 본문 전체를 거절하고, 그 폰은 다시는 저장하지 못한다. 반쪽만 `U+FFFD`로
 * 바꿔 읽는다.
 */
function tb_json(string $body, bool $assoc)
{
    $value = json_decode($body, $assoc);
    if (json_last_error() !== JSON_ERROR_UTF16) {
        return $value;
    }
    $pair = 'u[dD][89abAB][0-9a-fA-F]{2}\\\\u[dD][c-fC-F][0-9a-fA-F]{2}';
    $half = 'u[dD][89a-fA-F][0-9a-fA-F]{2}';
    return json_decode((string) preg_replace_callback(
        "/\\\\(?:{$pair}|({$half})|.)/s",
        static fn (array $found): string => isset($found[1]) ? '\ufffd' : $found[0],
        $body,
    ), $assoc);
}

/**
 * `config.php`를 읽는다.
 *
 * 손으로 고치는 파일이라 편집기가 앞에 BOM이나 빈 줄을 끼워 넣기 쉽다. 그 한
 * 글자가 먼저 나가면 뒤의 상태 코드가 전부 200이 되어 「코드가 틀렸다」도 성공으로
 * 보인다. 그래서 파일이 흘린 출력은 버린다.
 */
function tb_config(string $path): array
{
    if (!is_file($path)) {
        tb_stop(500, 'not_configured', 'config.php가 없어요. config.sample.php를 복사하세요.');
    }
    ob_start();
    try {
        $config = require $path;
    } catch (ParseError $error) {
        ob_end_clean();
        tb_stop(500, 'not_configured', 'config.php의 ' . $error->getLine() . '번째 줄 근처 문법이 틀렸어요.');
    }
    ob_end_clean();

    if (!is_array($config)) {
        tb_stop(500, 'not_configured', '설정 파일(config.php)을 읽을 수 없어요. 자리와 권한을 확인해 주세요.');
    }
    if (!isset($config['DATA_DIR'])) {
        tb_stop(500, 'not_configured', 'config.php에 DATA_DIR이 필요해요.');
    }
    return $config;
}

/**
 * 코드로 쓸 수 있는 값인가. 아니면 문을 여는 대신 여기서 멈춘다.
 *
 * 영문·숫자·기호만 받는 이유는 이 값이 HTTP 헤더로 오기 때문이다 — 한글이나
 * 공백이 든 코드는 폰에서 아무리 정확히 쳐도 맞지 않는다.
 */
function tb_check_code(string $name, string $code): string
{
    if (
        strlen($code) < TB_MIN_CODE_LEN
        || preg_match('/^[\x21-\x7e]+$/D', $code) !== 1
        || strpos($code, TB_SAMPLE_PREFIX) === 0
    ) {
        tb_stop(500, 'not_configured', "config.php의 {$name}에 " . TB_MIN_CODE_LEN . '자 이상의 코드가 필요해요 (영문·숫자·기호).');
    }
    return $code;
}

/** 요청의 호스트 이름 — 소문자, 포트와 끝점(`.`) 없이. */
function tb_host(): string
{
    $raw = $_SERVER['HTTP_HOST'] ?? '';
    if (!is_string($raw)) {
        return '';
    }
    $host = strtolower(trim($raw));
    $host = preg_replace('/:\d+$/', '', $host) ?? '';
    return rtrim($host, '.');
}

/**
 * 이 요청이 속한 자리.
 *
 * - `fixed`   — 도메인이 세션을 정했는가(`SITES`가 있는가).
 * - `session` — 그 세션. `fixed`가 아니면 `null`이고, 부르는 쪽이 `active.json`을 본다.
 * - `token`   — 이 자리의 접속 코드.
 * - `sites`   — 관리자 화면용 `[{host, session}]`. **코드는 절대 싣지 않는다.**
 *
 * 모르는 호스트는 404다. 기본 세션으로 흘려보내면 도메인을 하나 잘못 적은 것이
 * 「남의 여행이 열린다」가 된다.
 */
function tb_site(array $config): array
{
    $sites = $config['SITES'] ?? null;

    if (!is_array($sites) || $sites === []) {
        $shared = tb_check_code('SYNC_TOKEN', (string) ($config['SYNC_TOKEN'] ?? ''));
        return ['fixed' => false, 'session' => null, 'token' => $shared, 'sites' => []];
    }

    $list  = [];
    $found = null;
    $host  = tb_host();
    foreach ($sites as $name => $site) {
        $siteHost = strtolower(trim((string) $name));
        $session  = is_array($site) && is_string($site['session'] ?? null) ? $site['session'] : '';
        $valid    = preg_match(TB_SESSION_PATTERN, $session) === 1;
        // 한 줄을 잘못 적어도 다른 여행은 열려야 한다 — 자기 줄만 문제 삼는다.
        if ($siteHost === $host) {
            if (!$valid) {
                tb_stop(500, 'not_configured', "config.php의 SITES에서 {$host}의 session이 올바르지 않아요 (영문 소문자·숫자·하이픈).");
            }
            $found = ['session' => $session, 'code' => (string) ($site['code'] ?? '')];
        }
        if ($valid) {
            $list[] = ['host' => $siteHost, 'session' => $session];
        }
    }

    if ($found === null) {
        tb_stop(404, 'unknown_site', '등록되지 않은 주소예요.');
    }
    // 공통 코드로 떨어지지 않는다: 여행마다 일행이 다르므로, 코드를 빠뜨린
    // 도메인이 조용히 다른 여행의 코드로 열리면 안 된다.
    $code = tb_check_code("SITES의 {$host}", $found['code']);

    return [
        'fixed'   => true,
        'session' => $found['session'],
        'token'   => $code,
        'sites'   => $list,
    ];
}

/**
 * 공지·보관 폴더처럼 「지금 열린 여행」에 딸린 설정이 사는 곳.
 *
 * 도메인이 세션을 정하면 그 세션의 폴더다 — 오사카의 공지가 제주에 뜨거나, 제주
 * 사진이 오사카 폴더에 쌓이면 안 된다. 아니면 M46부터 써 온 `DATA_DIR` 그대로다.
 */
function tb_scope_dir(string $dataDir, array $site): string
{
    return $site['fixed'] ? $dataDir . '/sessions/' . $site['session'] : $dataDir;
}

/**
 * 방문자의 주소.
 *
 * 컨테이너는 `127.0.0.1`에만 열려 있고 거기 닿는 것은 cloudflared뿐이라
 * `REMOTE_ADDR`는 언제나 같은 값이다. 진짜 주소는 Cloudflare가 적어 주는 헤더에
 * 있다 — 바깥에서 이 헤더를 위조해 보내도 Cloudflare가 덮어쓴다.
 */
function tb_client_ip(): string
{
    foreach (['HTTP_CF_CONNECTING_IP', 'REMOTE_ADDR'] as $key) {
        $value = $_SERVER[$key] ?? '';
        if (is_string($value) && filter_var($value, FILTER_VALIDATE_IP) !== false) {
            return $value;
        }
    }
    return 'unknown';
}

/**
 * 「한 주소」의 이름. IPv6는 앞 64비트까지만 본다 — 집 하나가 그 뒤 64비트를
 * 통째로 받으므로, 전부 세면 요청마다 새 주소로 바꿔 가며 끝없이 추측할 수 있다.
 */
function tb_client_key(string $scope): string
{
    $ip     = tb_client_ip();
    $packed = @inet_pton($ip);
    if (is_string($packed) && strlen($packed) === 16) {
        $ip = bin2hex(substr($packed, 0, 8));
    }
    return hash('sha256', $scope . '|' . $ip);
}

/** 아직 살아 있는 실패 기록. */
function tb_live_failures(string $raw, int $now): array
{
    $parsed = json_decode($raw, true);
    return array_filter(is_array($parsed) ? $parsed : [], static function ($row) use ($now): bool {
        return is_array($row) && isset($row['at'], $row['tried']) && is_array($row['tried'])
            && $row['at'] > $now - TB_FAIL_WINDOW_SEC;
    });
}

/**
 * 코드를 확인하고, 틀렸으면 여기서 끝낸다.
 *
 * `$scope`는 어느 문인가다(도메인 또는 `admin`). 제주 코드를 헤매는 사람이 같은
 * 집 와이파이의 오사카까지 잠그지 않게 문마다 따로 센다.
 *
 * 맞은 요청은 디스크에 아무것도 쓰지 않는다 — 폴링이 몇 초마다 오는 길이라
 * 성공까지 기록하면 SD카드가 닳는다.
 *
 * **같은 틀린 값의 반복은 한 번으로 센다.** 코드를 바꾼 날, 옛 코드를 든 폰은
 * 새 코드를 입력하기 전까지 폴링으로 계속 401을 받는다. 그것까지 세면 새 코드를
 * 치기도 전에 스스로를 잠근다. 대입 공격은 매번 다른 값을 보내므로 그대로 걸린다.
 */
function tb_require_code(string $dataDir, string $scope, string $expected, $presented): void
{
    $file = $dataDir . '/.auth-failures.json';
    $key  = tb_client_key($scope);
    $now  = time();

    $row    = null;
    $handle = is_file($file) ? @fopen($file, 'r') : false;
    if ($handle !== false) {
        // 옆에서 고쳐 쓰는 중간을 읽으면 기록이 없는 것으로 보여 문이 잠깐 열린다.
        flock($handle, LOCK_SH);
        $row = tb_live_failures((string) stream_get_contents($handle), $now)[$key] ?? null;
        fclose($handle);
    }

    // 막힌 주소는 맞는 코드로도 못 들어온다. 그러지 않으면 막힘이 「계속 대 봐,
    // 맞으면 열어 줄게」가 된다.
    if ($row !== null && count($row['tried']) >= TB_FAIL_LIMIT) {
        header('Retry-After: ' . max(1, (int) $row['at'] + TB_FAIL_WINDOW_SEC - $now));
        tb_stop(429, 'too_many_attempts', '코드를 너무 많이 틀렸어요. 15분 뒤에 다시 시도해 주세요.');
    }

    if (is_string($presented) && hash_equals($expected, $presented)) {
        return;
    }

    // 코드 없이 두드린 것은 추측이 아니다 — 세지 않고 돌려보낸다.
    if (is_string($presented) && $presented !== '' && is_dir($dataDir)) {
        tb_record_failure($file, $key, substr(hash('sha256', $presented), 0, 16), $now);
    }
    tb_stop(401, 'unauthorized');
}

/**
 * 관리자 화면을 뺀 모든 endpoint의 같은 첫 걸음: 설정을 읽고, 도메인의
 * 여행을 정하고, 그 여행의 코드를 확인한다. 돌아왔다면 들어와도 되는 요청이다.
 *
 * @return array{config:array, site:array, dataDir:string}
 */
function tb_enter(string $configPath): array
{
    $config  = tb_config($configPath);
    $site    = tb_site($config);
    $dataDir = rtrim((string) $config['DATA_DIR'], '/');
    tb_require_code($dataDir, $site['fixed'] ? tb_host() : 'shared', $site['token'], $_SERVER['HTTP_X_SYNC_TOKEN'] ?? '');
    return ['config' => $config, 'site' => $site, 'dataDir' => $dataDir];
}

/**
 * 파일 하나를 통째로 바꾼다: 같은 폴더의 임시 파일에 다 적고, 디스크에 닿은 것을
 * 확인한 뒤 `rename`. 읽는 쪽은 언제나 옛것 아니면 새것을 본다.
 *
 * `fsync`가 없으면 전원이 나갔을 때 이름만 바뀌고 내용은 빈 파일이 남을 수 있다 —
 * SD카드로 도는 기기에서는 실제로 일어나는 일이다.
 */
function tb_write_atomic(string $target, string $contents): bool
{
    $tmp = tempnam(dirname($target), '.data-');
    if ($tmp === false) {
        return false;
    }
    $handle = fopen($tmp, 'wb');
    if ($handle === false) {
        @unlink($tmp);
        return false;
    }
    $ok = fwrite($handle, $contents) === strlen($contents) && fflush($handle) && fsync($handle);
    fclose($handle);

    if ($ok) {
        @chmod($tmp, 0640);
        $ok = rename($tmp, $target);
    }
    if (!$ok) {
        @unlink($tmp);
    }
    return $ok;
}

/** 관리자가 정한 보관 폴더 이름 (M46). 없거나 모양이 틀리면 `''`. */
function tb_archive_folder(string $scopeDir): string
{
    $settings = json_decode((string) @file_get_contents($scopeDir . '/archive-settings.json'), true);
    $folder   = is_array($settings) ? ($settings['folder'] ?? '') : '';
    return is_string($folder) && preg_match('/^[a-z0-9][a-z0-9-]{0,63}$/D', $folder) === 1 ? $folder : '';
}

/**
 * NAS가 「다 받았다」고 적어 둔 이름들 (M64) — `docs/archive-contract.md`.
 *
 * 서버에서 지워진 원본의 이름도 계속 들어 있다. 쓰는 쪽은 NAS와 짝이 되는 작업이고
 * 앱은 읽기만 한다. 파일이 없으면 아직 연동 전이라는 뜻이라 `checkedAt`이 `null`이다.
 */
function tb_archive_nas(string $tripDir): array
{
    $parsed = json_decode((string) @file_get_contents($tripDir . '/_nas.json'), true);
    if (!is_array($parsed) || !is_int($parsed['checkedAt'] ?? null) || !is_array($parsed['files'] ?? null)) {
        return ['checkedAt' => null, 'files' => []];
    }
    return [
        'checkedAt' => $parsed['checkedAt'],
        'files'     => array_values(array_unique(array_filter($parsed['files'], 'is_string'))),
    ];
}

/** 여행 폴더 하나의 원본 — 서버에 있는 것, 그중 NAS가 아직 안 받은 것, 받은 것. */
function tb_archive_tally(string $tripDir): array
{
    $nas  = tb_archive_nas($tripDir);
    $here = [];
    // `*`는 `.`으로 시작하는(쓰는 중인) 이름을 고르지 않는다. `_`는 앱과 NAS의 쪽지다.
    foreach (glob($tripDir . '/[!_]*') ?: [] as $path) {
        if (is_file($path)) {
            $here[basename($path)] = (int) filesize($path);
        }
    }
    return [
        'count'     => count($here),
        'bytes'     => array_sum($here),
        'waiting'   => count(array_diff(array_keys($here), $nas['files'])),
        'moved'     => count($nas['files']),
        'checkedAt' => $nas['checkedAt'],
    ];
}

/**
 * 받은 본문이 보낸 쪽이 말한 길이와 다른가. 지하철에서 끊긴 업로드는 앞부분만
 * 도착하는데, 그것을 저장하면 반쪽 사진이 멀쩡한 사진 자리를 차지한다.
 */
function tb_truncated(string $body): bool
{
    $declared = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
    return $declared > 0 && strlen($body) !== $declared;
}

/** 틀린 값 하나를 적는다. 못 적으면 조용히 넘어간다 — 기록 실패가 문을 막지 않게. */
function tb_record_failure(string $file, string $key, string $digest, int $now): void
{
    $handle = @fopen($file, 'c+');
    if ($handle === false) {
        return;
    }
    if (!flock($handle, LOCK_EX)) {
        fclose($handle);
        return;
    }

    $seen = tb_live_failures((string) stream_get_contents($handle), $now);
    $row = $seen[$key] ?? ['at' => $now, 'tried' => []];
    if (!in_array($digest, $row['tried'], true)) {
        $row['tried'][] = $digest;
        // 가장 최근에 틀린 주소가 맨 뒤로 가도록 지웠다 다시 넣는다.
        unset($seen[$key]);
        $seen[$key] = $row;
        // 넘치면 오래된 것부터, 단 **막힌 주소는 마지막까지** 남긴다. 그러지 않으면
        // 주소를 많이 가진 쪽이 자기 기록을 밀어내고 처음부터 다시 추측한다.
        if (count($seen) > TB_FAIL_MAX_IPS) {
            $blocked = array_filter($seen, static function (array $row): bool {
                return count($row['tried']) >= TB_FAIL_LIMIT;
            });
            $seen = array_slice(array_diff_key($seen, $blocked) + $blocked, -TB_FAIL_MAX_IPS, null, true);
        }

        rewind($handle);
        ftruncate($handle, 0);
        fwrite($handle, (string) json_encode($seen));
        fflush($handle);
    }
    flock($handle, LOCK_UN);
    fclose($handle);
}
