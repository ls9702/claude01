<?php
/**
 * Trip Board — sync configuration.
 *
 * Copy this file to `config.php` next to `data.php` and edit it. `config.php`
 * is gitignored: the token is the only thing standing between the open
 * internet and your trips, so it must never be committed.
 *
 *     cp config.sample.php config.php
 *     php -r 'echo bin2hex(random_bytes(24)), PHP_EOL;'   # a decent token
 *
 * 라즈베리 파이(M56): `/srv/trip-board/config/config.php`로 두면 컨테이너가 읽어
 * 간다. DATA_DIR·ARCHIVE_DIR은 컨테이너 안의 경로라 아래 값 그대로 쓴다.
 * 전체 순서는 `docs/deploy-pi.md`.
 */

return [
    /**
     * 도메인 → 여행 (M56).
     *
     * 주소마다 열리는 여행(세션)과 **그 여행의 접속 코드**를 적는다. 처음 온
     * 기기는 이 코드를 한 번 입력해야 들어온다. 여행마다 다른 코드를 쓰면 제주
     * 일행이 오사카를 볼 수 없다. 코드는 12자 이상, 영문·숫자·기호만.
     *
     *     openssl rand -base64 18      # 코드 하나 만들기
     *
     * 새 여행: 여기에 한 덩이를 더하고, Cloudflare Tunnel에 같은 호스트 이름을
     * 추가하면 끝이다. 여기 없는 주소로 온 요청은 404를 받는다.
     *
     * 비워 두면(`[]`) 예전 방식이다: 주소가 무엇이든 SYNC_TOKEN 하나로 들어오고,
     * 어느 세션을 볼지는 관리자 화면의 「전환」이 모두에게 정한다.
     */
    'SITES' => [
        // 'osaka.example.com' => ['session' => 'osaka', 'code' => '여기에-긴-코드'],
        // 'jeju.example.com'  => ['session' => 'jeju',  'code' => '여기에-다른-코드'],
    ],

    /**
     * SITES를 쓰면 필요 없다 — 도메인마다 자기 코드가 있으므로 무시된다.
     *
     * Shared secret the app sends in the `X-Sync-Token` header. Any long random
     * string; compared with hash_equals, so length is the only thing that
     * matters. CHANGE THIS.
     */
    'SYNC_TOKEN' => 'change-me-to-a-long-random-string',

    /**
     * Second shared secret, for `admin.php` only (M46).
     *
     * This is the password the 설정 → 관리자 screen asks for. It buys three
     * things the sync token deliberately does not: making a session, renaming
     * one, and **switching which session everybody sees**. Both travellers hold
     * SYNC_TOKEN; only the person who runs the server should hold this one, so
     * make it a different string, not the same one.
     *
     *     php -r 'echo bin2hex(random_bytes(24)), PHP_EOL;'
     *
     * Leave it as it is and `admin.php` answers 500 not_configured — the app
     * simply keeps working on the single (default) session, exactly as before.
     */
    'ADMIN_TOKEN' => 'change-me-to-another-long-random-string',

    /**
     * Where the workspace and its rotating backups live. Always OUTSIDE the web
     * root — then even a misconfigured server cannot hand `data.json` out over
     * plain HTTP. In the container this is a volume; leave it as it is.
     *
     * Since M46 the layout underneath is one level deeper, so that several
     * groups can share one address:
     *
     *     DATA_DIR/active.json                  {"active":"default"}
     *     DATA_DIR/sessions/<id>/data.json      the workspace + backups + daily/
     *     DATA_DIR/sessions/<id>/photos/        card photos, one JPEG per id
     *
     * Nothing to do on an existing install: the first request after the upgrade
     * moves `data.json` and `photos/` into `sessions/default/` by itself, once.
     * Budget the space the same way as before — ~500KB per photo, 12 per card.
     */
    'DATA_DIR' => '/data',

    /**
     * 여행 사진 보관함 (M46) — where 📤 「사진 보관」 files its originals.
     *
     * A base path, and only a base path. The 관리자 screen chooses the single
     * subfolder under it (`2026-11-osaka` and the like); nothing the browser
     * sends can escape this directory. 라즈베리 파이에서는 `/srv/trip-board/archive`가
     * 이 자리에 붙는다. 원본은 PC나 NAS가 **가져가는** 방향으로 옮긴다 — 파이에
     * NAS를 마운트하지 않는다(docs/deploy-pi.md).
     *
     * The web user has to be able to write here. Leave it empty and the
     * 사진 보관 button says the archive is not set up yet; everything else in
     * the app is unaffected.
     */
    'ARCHIVE_DIR' => '/archive',

    /**
     * Google AI Studio key for the AI 도우미 (M11), used only by `ai.php`.
     *
     * Leave it empty and everything else keeps working: `ai.php?ping=1` then
     * answers `{"ok":true,"ai":false}` and the app hides its ✨ buttons. The
     * key never reaches the browser — that is the entire point of `ai.php`.
     *
     *     https://aistudio.google.com/apikey
     */
    'GEMINI_API_KEY' => '',

    /**
     * Optional: which Gemini model ai.php calls. Leave it out to use the
     * default (gemini-2.5-flash). Set e.g. 'gemini-2.5-pro' if you prefer.
     */
    // 'GEMINI_MODEL' => 'gemini-2.5-flash',
];
