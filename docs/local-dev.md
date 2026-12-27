# 내 PC에서 이어서 작업하기

클라우드 세션 대신 내 PC에서 고치고, 시험하고, 배포 zip까지 만드는 순서다. 맥과 리눅스, 윈도우의 WSL2(Ubuntu)에서 같은 명령을 쓴다. 윈도우 PowerShell에서는 서버 시험이 돌지 않으므로 WSL2 안에서 한다.

프로젝트 자체의 설명과 규칙은 [`HANDOFF.md`](HANDOFF.md), 파이에 올리는 순서는 [`deploy-pi.md`](deploy-pi.md)에 있다.

## 1. 한 번만 하는 준비

| 필요한 것 | 어디에 쓰나 |
|---|---|
| git, Node 22, Python 3.9 이상 | 앱 빌드와 시험, zip 만들기 |
| PHP 8.3 이상(curl·mbstring 확장), Composer | 서버 시험 |
| Docker | 내 PC에서 진짜 서버로 띄워 보기 (3절) |

맥은 `brew install git node@22 python php composer`, Docker는 Docker Desktop이다. `node@22`는 설치가 끝날 때 나오는 PATH 안내를 따라야 `node -v`가 22로 나온다.

```bash
git clone https://github.com/ls9702/claude01.git trip-board
cd trip-board
git switch claude/mobile-macbook-session-sync-xs40tt   # 기본 브랜치이자 작업 브랜치

npm ci                                   # npm install이 아니라 ci — 잠긴 버전 그대로
npx playwright install chromium          # 브라우저 시험용. 리눅스·WSL2는 뒤에 --with-deps
composer install --working-dir=server    # AI가 쓰는 공식 SDK
```

`npm ci`가 취약점 경고를 보여도 `npm audit fix --force`는 돌리지 않는다. 경고는 개발 도구의 것이고 앱에 들어가는 라이브러리에는 없다. 그 명령은 잠가 둔 시험 도구의 버전을 바꿔 버린다.

## 2. 고치고 시험하기

```bash
npm run dev          # http://localhost:5173 — 고치면 바로 바뀐다. 서버 없이 이 브라우저에만 저장된다
```

커밋하기 전에는 다섯 가지가 모두 통과해야 한다. 순서도 중요하다. 브라우저 시험은 `dist/`를 열어 보므로 빌드가 먼저다.

```bash
npm run typecheck
npm run build
npm run test
npm run test:server
npm run e2e -- --workers=4 --trace off    # 넷이 함께 돌면 6분쯤. PC가 버거우면 숫자를 줄인다
```

지금 통과하는 개수는 `HANDOFF.md` §4의 5번에 있다. 일부만 볼 때는 `npm run e2e -- people memo`처럼 파일 이름을 붙인다.

이 개수는 리눅스에서 잰 것이고 맥에서는 아직 돌려 보지 않았다. 맥에서 처음 돌렸을 때 화면 크기를 재는 시험이 몇 픽셀 차이로 실패하면 글꼴 차이일 수 있으니, 코드를 고치기 전에 그 차이부터 본다.

## 3. 내 PC에서 진짜 서버로 보기

동기화, 접속 코드, 관리자 화면은 `npm run dev`로는 볼 수 없다. 파이에 올라가는 것과 같은 컨테이너를 내 PC에 띄운다. 여기 적힌 코드는 내 PC에서만 열리는 시험용이다. **파이에서 쓰는 코드와 키를 이 폴더에 넣지 않는다.**

```bash
mkdir -p trip-home.local/config trip-home.local/data trip-home.local/archive     # .local은 git이 무시한다
cp deploy/pi/bootstrap-config.sample.json trip-home.local/config/bootstrap-config.json
cat > trip-home.local/config/config.php <<'PHP'
<?php return [
    'SITES' => ['localhost' => ['session' => 'local', 'code' => 'local-test-code']],
    'ADMIN_TOKEN' => 'local-test-admin',
    'DATA_DIR' => '/data',
    'ARCHIVE_DIR' => '/archive',
    'ANTHROPIC_API_KEY' => '',
];
PHP
sudo chown -R 33:33 trip-home.local/data trip-home.local/archive                  # 리눅스·WSL2에서만

npm run build
TRIP_HOME="$PWD/trip-home.local" docker compose -f deploy/pi/compose.yaml up -d --build
```

http://localhost:8080 을 열고 접속 코드에 `local-test-code`를 넣는다. 관리자 비밀번호는 `local-test-admin`이다. 앱을 고친 뒤에는 마지막 두 줄을 다시 돌리고, 화면에 뜨는 「새 버전」을 누른다. 끌 때는 `up -d --build` 대신 `down`을 붙인다. 8080을 다른 프로그램이 쓰고 있으면 앞에 `TRIP_PORT=8081`을 더한다.

## 4. 배포 zip 만들기

1. 버전을 올린다. 화면 전체가 바뀌는 큰 변경은 앞자리를(`2.0`), 나머지는 뒷자리를 올린다(`1.1`). `src/patchNotes.ts` 맨 앞에 그 버전의 회차를 더하고 `npm version 1.1.0 --no-git-tag-version`으로 `package.json`을 맞춘다. 앱의 NEW 배지와 버전 표시, zip 이름이 이것을 따른다.
2. 시험을 통과시키고 커밋한다.
3. 묶는다.

```bash
npm run build && npm run pack
```

비밀값이 섞였거나, 빌드가 오래됐거나, 두 곳의 버전이 다르면 만들지 않고 이유를 말한다. 만든 `trip-board-1.1.zip`은 git에 올라가지 않는다. 파이에 올리는 순서는 `deploy-pi.md` 8절이다.

`git push`를 하면 GitHub Pages의 확인용 주소도 몇 분 뒤 새 화면으로 바뀐다. 파이는 zip을 올려야 바뀐다.

## 5. 내 PC의 Claude Code로 이어 가기

받아 둔 폴더(`trip-board`)에서 둘 중 하나로 시작한다.

- **새로 시작 (권장):** `claude`를 실행하고 첫 메시지를 이렇게 보낸다.
  > docs/HANDOFF.md와 docs/local-dev.md를 읽고 이어서 진행. 오늘 할 일: ○○○
- **클라우드 대화를 그대로 가져오기:** 클라우드 세션에서 `/teleport`를 입력하면 붙여 넣을 명령이 나온다. claude.ai 계정으로 로그인되어 있어야 하고, 커밋하지 않은 변경이 없어야 한다. 오래된 대화는 요약만 넘어온다.

한 번에 한쪽에서만 작업한다. 시작할 때 `git pull`, 끝낼 때 `git push`를 하면 두 쪽이 어긋나지 않는다.

## 6. 어디서 작업하든 지킬 것

- 저장소는 **공개**다. 실제 도메인, 집 네트워크 주소, 접속 코드, 키를 어느 파일에도 적지 않는다.
- 비밀번호, 터널 토큰, API 키를 대화창에 붙여 넣지 않는다. 파이의 `config/config.php`나 git이 무시하는 파일에만 둔다.
- 공유기 포트를 여는 방법(포트포워딩, UPnP, DMZ)은 해결책으로 쓰지 않는다.
- 방화벽, SSH, 초기화처럼 접속이 끊길 수 있는 변경은 내용을 먼저 보고 승인한 뒤 실행한다.
- 메뉴와 명령은 버전마다 바뀐다. 실행하기 전에 그 제품의 공식 문서를 확인한다.
- 단계가 끝날 때마다 한 일과 확인한 결과를 `PROGRESS.md`에 적는다.
