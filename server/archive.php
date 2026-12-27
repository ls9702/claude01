<?php
/**
 * Trip Board — 여행 사진 원본 보관 (M46 · M64).
 *
 * 카드 사진(`image.php`)과 반대다. 줄이지도 다시 압축하지도 않고, 카메라에서 나온
 * 바이트를 그대로 디스크에 둔다. 앱의 계획 데이터는 이 파일들을 가리키지 않고, 앱은
 * 원본을 다시 읽지 않는다.
 *
 * ## 마지막 보관 장소는 NAS다
 *
 * 서버는 잠시 받아 두는 곳이다. NAS가 이 폴더를 **가져가고**, 받은 것이 확인된
 * 원본은 며칠 뒤 서버에서 지워진다. 여기서 NAS로 보내는 코드는 없고, 두지도 않는다 —
 * 인터넷에 열린 서버가 뚫려도 NAS까지 가는 길이 없어야 한다. 가져가는 쪽과 맞춘 약속은
 * `docs/archive-contract.md`에 있다. 아래의 폴더·이름·파일 모양을 바꾸면 그쪽도 바뀐다.
 *
 *   ARCHIVE_DIR / <폴더> / <여행 id> / <이름>-<내용 해시 12자>.<확장자>
 *                                   / _trip.json   여행 이름 (앱이 쓴다)
 *                                   / _nas.json    NAS가 받은 이름들 (앱은 읽기만)
 *   `.`으로 시작하는 이름은 아직 쓰는 중이다.
 *
 * 이름에 내용의 해시를 넣는 이유: 서버에서 지워진 이름이 비었다고 다시 쓰이면, 새
 * 사진이 NAS에 있는 옛 `IMG_0001.jpg`를 덮는다. 내용이 다르면 이름도 다르게 해 두면
 * 무엇을 언제 지우든 그런 일이 없다. 같은 사진을 두 번 올려도 한 장이다.
 *
 * ## 계약
 *
 *   GET  ?check=1[&trip=<id>] → 200 {ok, writable, folder, detail, [waiting, moved, checkedAt]}
 *   POST ?name=&trip=<id>&trip_name=<이름>
 *                             → 200 {ok, folder, name, path, bytes, already}
 *                               400 bad_type | bad_trip | empty | truncated
 *                               409 no_folder      보관 폴더 미설정
 *                               413 payload_too_large | php_limit
 *                               500 not_configured | storage_error
 *                               507 no_space
 *
 * 인증은 `X-Sync-Token`이다. 사진은 일행 모두가 올리고, 폴더를 정하는 것만 관리자다.
 * 폴더와 여행 id는 화이트리스트로만 받는다 — 둘 다 `.`과 `/`가 없어 밖으로 나갈 수 없다.
 *
 * 동영상은 받지 않는다. 폰의 4K 한 편이 수백 MB고, 브라우저 업로드에는 이어받기가 없다.
 */

declare(strict_types=1);

require_once __DIR__ . '/site.php';

/**
 * Largest single photo accepted, 64MB.
 *
 * Comfortably above a 48-megapixel HEIC or a RAW-ish JPEG, and well under what
 * `upload_max_filesize` / `post_max_size` are usually set to. PHP's own limits
 * still win; when they bite, the body arrives empty and we say so in Korean.
 */
const MAX_BODY_BYTES = 64 * 1024 * 1024;

/** Photo extensions we will file. Videos are deliberately absent — see above. */
const ALLOWED_EXTENSIONS = ['jpg', 'jpeg', 'png', 'heic', 'heif', 'webp'];

/** 여행 id — 클라이언트의 `newId()`(nanoid)가 쓰는 글자들. */
const TRIP_ID_PATTERN = '/^[A-Za-z0-9_-]{1,64}$/D';

/** 이름 끝에 붙는 내용 해시의 길이. 48비트면 한 여행에서 겹칠 일이 없다. */
const HASH_LEN = 12;

/**
 * 늘 비워 두는 자리(MB). 여행 데이터도 같은 SD카드에 산다 — 원본이 끝까지 채우면
 * 일정과 메모까지 저장되지 않는다.
 */
const KEEP_FREE_MB = 1024;

/** Longest stored filename, extension included. */
const MAX_NAME_LEN = 120;

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

function respond(int $status, $payload)
{
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(int $status, string $code, string $detail = '')
{
    $payload = ['error' => $code];
    if ($detail !== '') {
        $payload['detail'] = $detail;
    }
    respond($status, $payload);
}

/**
 * Rebuilds a filename out of what arrived, or `null` when there is no usable
 * photo name in it.
 *
 * Never trusts, always reconstructs: `basename` first (so `../../etc/passwd`
 * becomes `passwd`), then the extension is checked against the whitelist, then
 * the stem is scrubbed down to `[A-Za-z0-9._-]`. A stem that scrubs away to
 * nothing — a Korean filename, which is the common case here — becomes `photo`,
 * because a name of `.jpg` is not a name.
 */
function safe_archive_name(string $raw): ?string
{
    $name = basename(str_replace('\\', '/', trim($raw)));
    if ($name === '' || $name === '.' || $name === '..') {
        return null;
    }

    $dot = strrpos($name, '.');
    if ($dot === false || $dot === 0) {
        return null;
    }
    $ext = strtolower(substr($name, $dot + 1));
    if (!in_array($ext, ALLOWED_EXTENSIONS, true)) {
        return null;
    }

    $stem = substr($name, 0, $dot);
    $stem = preg_replace('/[^A-Za-z0-9._-]+/', '_', $stem) ?? '';
    $stem = trim($stem, '._-');
    if ($stem === '') {
        $stem = 'photo';
    }
    $stem = substr($stem, 0, MAX_NAME_LEN - strlen($ext) - 1);

    return $stem . '.' . $ext;
}

/** `IMG_0001.jpg` + 내용 → `IMG_0001-1a2b3c4d5e6f.jpg`. */
function stored_name(string $name, string $body): string
{
    $dot  = (int) strrpos($name, '.');
    $ext  = substr($name, $dot);
    $hash = '-' . substr(hash('sha256', $body), 0, HASH_LEN);
    return substr($name, 0, min($dot, MAX_NAME_LEN - strlen($hash . $ext))) . $hash . $ext;
}

/** 이만큼 더 받아도 비워 둘 자리가 남는가. 재지 못하면 막지 않는다. */
function has_room(string $archiveDir, array $config, int $bytes): bool
{
    $free = @disk_free_space($archiveDir);
    $keep = (int) ($config['ARCHIVE_KEEP_FREE_MB'] ?? KEEP_FREE_MB) * 1024 * 1024;
    return $free === false || $free - $bytes > $keep;
}

/**
 * 폴더를 연 사람이 어느 여행인지 알게 하는 작은 파일. id는 바뀌지 않지만 여행 이름은
 * 바뀐다. 못 적어도 사진 보관은 계속한다.
 */
function write_trip_note(string $dir, string $trip, string $rawName): void
{
    $name = trim((string) preg_replace('/[\p{C}\s]+/u', ' ', $rawName));
    $note = json_encode(
        ['v' => 1, 'id' => $trip, 'name' => mb_substr($name, 0, 80)],
        JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT,
    ) . "\n";
    if ($name !== '' && @file_get_contents($dir . '/_trip.json') !== $note) {
        tb_write_atomic($dir . '/_trip.json', $note);
    }
}

/* ------------------------------------------------------------------ *
 * Configuration & auth — before anything touches the disk (M56 — site.php)
 * ------------------------------------------------------------------ */

['config' => $config, 'site' => $site, 'dataDir' => $dataDir] = tb_enter(__DIR__ . '/config.php');
$archiveDir = isset($config['ARCHIVE_DIR']) ? rtrim((string) $config['ARCHIVE_DIR'], '/') : '';

$folder = tb_archive_folder(tb_scope_dir($dataDir, $site));
$trip   = $_GET['trip'] ?? '';
$tripOk = is_string($trip) && preg_match(TRIP_ID_PATTERN, $trip) === 1;

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

/* ------------------------------------------------------------------ *
 * ?check=1 — 지금 사진을 올릴 수 있는가 (M47), 그 여행의 원본은 어디까지 갔는가 (M64)
 * ------------------------------------------------------------------ */

if (($method === 'GET' || $method === 'HEAD') && isset($_GET['check'])) {
    $detail = '';
    if ($archiveDir === '') {
        $detail = 'config.php에 ARCHIVE_DIR이 없어요.';
    } elseif ($folder === '') {
        $detail = '보관 폴더가 정해지지 않았어요.';
    } else {
        // 아직 없는 폴더는 여기서 만든다 — 첫 업로드가 어차피 만들 것이고, 만들어
        // 봐야 「쓸 수 있다」가 사실이 된다.
        $dir = $archiveDir . '/' . $folder;
        if (!is_dir($dir)) {
            @mkdir($dir, 0770, true);
        }
        if (!is_dir($dir) || !is_writable($dir)) {
            $detail = '보관 폴더에 쓸 수 없어요. ARCHIVE_DIR 권한을 확인해 주세요.';
        } elseif (!has_room($archiveDir, $config, 0)) {
            $detail = '서버에 남은 공간이 부족해요.';
        }
    }

    $answer = ['ok' => true, 'writable' => $detail === '', 'folder' => $folder, 'detail' => $detail];
    if ($tripOk && $archiveDir !== '' && $folder !== '') {
        $tally = tb_archive_tally($archiveDir . '/' . $folder . '/' . $trip);
        $answer += ['waiting' => $tally['waiting'], 'moved' => $tally['moved'], 'checkedAt' => $tally['checkedAt']];
    }
    respond(200, $answer);
}

if ($method !== 'POST') {
    header('Allow: GET, POST');
    fail(405, 'method_not_allowed');
}

if ($archiveDir === '') {
    fail(500, 'not_configured', 'config.php에 ARCHIVE_DIR을 설정해 주세요.');
}

/* ------------------------------------------------------------------ *
 * Where to (the admin's folder, then the trip) and what to call it
 * ------------------------------------------------------------------ */

if ($folder === '') {
    fail(409, 'no_folder', '보관할 폴더가 아직 정해지지 않았어요. 관리자에게 문의해 주세요.');
}
if (!$tripOk) {
    fail(400, 'bad_trip', '어느 여행의 사진인지 알 수 없어요. 앱을 새로 고친 뒤 다시 보내 주세요.');
}

$name = safe_archive_name((string) ($_GET['name'] ?? ''));
if ($name === null) {
    fail(400, 'bad_type', '사진 파일만 보관할 수 있어요 (jpg·png·heic·webp).');
}

/* ------------------------------------------------------------------ *
 * The bytes
 * ------------------------------------------------------------------ */

$declared = isset($_SERVER['CONTENT_LENGTH']) ? (int) $_SERVER['CONTENT_LENGTH'] : 0;
if ($declared > MAX_BODY_BYTES) {
    fail(413, 'payload_too_large', '사진 한 장이 너무 커요 (최대 64MB).');
}
// 본문을 받기 전에 본다 — 못 둘 사진을 다 받고 나서 거절하면 폰의 데이터만 쓴다.
if (!has_room($archiveDir, $config, $declared)) {
    fail(507, 'no_space', '서버에 남은 공간이 부족해서 보관하지 못했어요. 사진은 폰에 그대로 두고 관리자에게 알려 주세요.');
}

$body = file_get_contents('php://input', false, null, 0, MAX_BODY_BYTES + 1);

// PHP's own ceilings (`post_max_size`, `upload_max_filesize`) cut the body off
// before this file ever runs, and what that looks like from here is a declared
// length with nothing behind it. Saying "본문이 비어 있어요" for that would send
// the owner looking for a bug in the app instead of at php.ini.
if (($body === false || $body === '') && $declared > 0) {
    fail(
        413,
        'php_limit',
        '서버가 받을 수 있는 크기를 넘었어요. 서버의 PHP 설정(post_max_size·upload_max_filesize)을 올려 주세요.',
    );
}
if ($body === false || $body === '') {
    fail(400, 'empty', '보낼 사진이 없어요.');
}
if (strlen($body) > MAX_BODY_BYTES) {
    fail(413, 'payload_too_large', '사진 한 장이 너무 커요 (최대 64MB).');
}
if (tb_truncated($body)) {
    fail(400, 'truncated', '사진이 끝까지 도착하지 않았어요. 다시 보내 주세요.');
}

$dir = $archiveDir . '/' . $folder . '/' . $trip;
if (!is_dir($dir) && !@mkdir($dir, 0770, true) && !is_dir($dir)) {
    fail(500, 'storage_error', '보관 폴더를 만들 수 없어요. ARCHIVE_DIR 권한을 확인해 주세요.');
}
if (!is_writable($dir)) {
    fail(500, 'storage_error', '보관 폴더에 쓸 수 없어요. ARCHIVE_DIR 권한을 확인해 주세요.');
}

$stored  = stored_name($name, $body);
$target  = $dir . '/' . $stored;
// 서버에 있거나 이미 NAS로 간 사진이면 다시 적지 않는다.
$already = is_file($target) || in_array($stored, tb_archive_nas($dir)['files'], true);
if (!$already && !tb_write_atomic($target, $body)) {
    fail(500, 'storage_error', '저장에 실패했어요.');
}
$tripName = $_GET['trip_name'] ?? '';
write_trip_note($dir, $trip, is_string($tripName) ? $tripName : '');

// 답에는 보관함 안의 상대 경로만 싣는다. 서버의 실제 경로는 관리자 화면의 것이다.
respond(200, [
    'ok'      => true,
    'folder'  => $folder,
    'name'    => $stored,
    'path'    => $folder . '/' . $trip . '/' . $stored,
    'bytes'   => strlen($body),
    'already' => $already,
]);
