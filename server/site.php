<?php
/**
 * Trip Board — 어느 도메인으로 들어왔는가, 그리고 들어와도 되는가 (M56).
 *
 * 다섯 endpoint(`data`·`image`·`archive`·`ai`·`admin`)가 함께 쓰는 두 가지:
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
const TB_SESSION_PATTERN = '/^[a-z0-9][a-z0-9-]{0,31}$/';

/** 이보다 짧은 접속 코드는 받지 않는다. 공개 주소에서 짧은 코드는 코드가 아니다. */
const TB_MIN_CODE_LEN = 12;

/** 한 주소가 창 하나 동안 낼 수 있는 **서로 다른** 틀린 코드의 수. */
const TB_FAIL_LIMIT = 10;

/** 그 창의 길이(초). 막힌 주소는 창이 지나면 저절로 풀린다. */
const TB_FAIL_WINDOW_SEC = 900;

/** 기억하는 주소의 상한 — 봇넷이 이 파일로 디스크를 채우지 못하게 한다. */
const TB_FAIL_MAX_IPS = 2000;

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
    $shared = isset($config['SYNC_TOKEN']) ? (string) $config['SYNC_TOKEN'] : '';
    $sites  = $config['SITES'] ?? null;

    if (!is_array($sites) || $sites === []) {
        return ['fixed' => false, 'session' => null, 'token' => $shared, 'sites' => []];
    }

    $list  = [];
    $found = null;
    $host  = tb_host();
    foreach ($sites as $name => $site) {
        $siteHost = strtolower(trim((string) $name));
        $session  = is_array($site) ? ($site['session'] ?? '') : '';
        if (!is_string($session) || preg_match(TB_SESSION_PATTERN, $session) !== 1) {
            tb_stop(500, 'not_configured', "SITES의 {$siteHost}에 올바른 session이 필요해요.");
        }
        $list[] = ['host' => $siteHost, 'session' => $session];
        if ($siteHost === $host) {
            $found = ['session' => $session, 'code' => (string) ($site['code'] ?? '')];
        }
    }

    if ($found === null) {
        tb_stop(404, 'unknown_site', '등록되지 않은 주소예요.');
    }
    // 공통 코드로 떨어지지 않는다: 여행마다 일행이 다르므로, 코드를 빠뜨린
    // 도메인이 조용히 다른 여행의 코드로 열리면 안 된다.
    if (strlen($found['code']) < TB_MIN_CODE_LEN) {
        tb_stop(500, 'not_configured', "SITES의 {$host}에 " . TB_MIN_CODE_LEN . '자 이상의 code가 필요해요.');
    }

    return [
        'fixed'   => true,
        'session' => $found['session'],
        'token'   => $found['code'],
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
 * 코드를 확인하고, 틀렸으면 여기서 끝낸다.
 *
 * 맞은 요청은 디스크에 아무것도 쓰지 않는다 — 폴링이 몇 초마다 오는 길이라
 * 성공까지 기록하면 SD카드가 닳는다.
 *
 * **같은 틀린 값의 반복은 한 번으로 센다.** 코드를 바꾼 날, 옛 코드를 든 폰은
 * 새 코드를 입력하기 전까지 폴링으로 계속 401을 받는다. 그것까지 세면 새 코드를
 * 치기도 전에 스스로를 잠근다. 대입 공격은 매번 다른 값을 보내므로 그대로 걸린다.
 */
function tb_require_code(string $dataDir, string $expected, $presented): void
{
    $file = $dataDir . '/.auth-failures.json';
    $key  = hash('sha256', tb_client_ip());
    $now  = time();

    $seen = [];
    if (is_file($file)) {
        $parsed = json_decode((string) @file_get_contents($file), true);
        $seen = is_array($parsed) ? $parsed : [];
    }
    $row  = $seen[$key] ?? null;
    $live = is_array($row) && isset($row['at'], $row['tried']) && is_array($row['tried'])
        && $row['at'] > $now - TB_FAIL_WINDOW_SEC;

    // 막힌 주소는 맞는 코드로도 못 들어온다. 그러지 않으면 막힘이 「계속 대 봐,
    // 맞으면 열어 줄게」가 된다.
    if ($live && count($row['tried']) >= TB_FAIL_LIMIT) {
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

    $parsed = json_decode((string) stream_get_contents($handle), true);
    $seen = [];
    foreach (is_array($parsed) ? $parsed : [] as $ip => $row) {
        if (is_array($row) && isset($row['at'], $row['tried']) && is_array($row['tried'])
            && $row['at'] > $now - TB_FAIL_WINDOW_SEC) {
            $seen[$ip] = $row;
        }
    }

    $row = $seen[$key] ?? ['at' => $now, 'tried' => []];
    if (!in_array($digest, $row['tried'], true)) {
        $row['tried'][] = $digest;
        // 가장 최근에 틀린 주소가 맨 뒤로 가도록 지웠다 다시 넣는다 — 넘치면
        // 앞에서부터, 즉 가장 오래된 것부터 버린다.
        unset($seen[$key]);
        $seen[$key] = $row;
        $seen = array_slice($seen, -TB_FAIL_MAX_IPS, null, true);

        rewind($handle);
        ftruncate($handle, 0);
        fwrite($handle, (string) json_encode($seen));
        fflush($handle);
    }
    flock($handle, LOCK_UN);
    fclose($handle);
}
