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
     * string of at least 12 letters, digits and symbols; compared with
     * hash_equals, so length is what matters. CHANGE THIS.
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
     * subfolder under it (`2026-11-osaka` and the like), and each trip gets its
     * own folder inside that; nothing the browser sends can escape this
     * directory. 라즈베리 파이에서는 `/srv/trip-board/archive`가 이 자리에 붙는다.
     * 원본은 NAS가 **가져가고**, 다 받은 것은 며칠 뒤 여기서 지운다 — 파이에 NAS를
     * 마운트하지 않는다. 맞춘 약속은 docs/archive-contract.md.
     *
     * The web user has to be able to write here. Leave it empty and the
     * 사진 보관 button says the archive is not set up yet; everything else in
     * the app is unaffected.
     */
    'ARCHIVE_DIR' => '/archive',

    /**
     * 원본 보관이 늘 비워 두는 자리(MB). 여행 데이터도 같은 저장 장치에 있어서,
     * 이보다 적게 남으면 원본 업로드를 거절한다.
     */
    // 'ARCHIVE_KEEP_FREE_MB' => 1024,

    /**
     * AI 도우미의 키 (M58부터 Claude) — 추천, 장소 찾기, 대화가 쓴다.
     *
     * https://platform.claude.com 에서 새로 만든다. 이 파일에만 있고 브라우저로
     * 내려가지 않는다. 비워 두면 앱이 AI 버튼을 숨기고 나머지는 그대로 돈다.
     *
     * 같은 곳에서 두 가지를 함께 해 둔다: 이 키의 작업 공간에 **월 사용 한도**를
     * 걸고, 웹 검색이 켜져 있는지 본다. 질문 하나가 대략 몇십 원이고, 웹 검색은
     * 1,000번에 10달러가 따로 붙는다.
     *
     * 구글 지도 키는 여기가 아니라 `bootstrap-config.json`에 있다.
     */
    'ANTHROPIC_API_KEY' => '',

    /** 여행 하나가 하루에 AI에게 물을 수 있는 횟수. 폭주를 막는 퓨즈다. */
    // 'AI_DAILY_LIMIT' => 200,
];
