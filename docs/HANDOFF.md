# Trip Board — 세션 핸드오프 문서

> 다음 세션의 Claude에게: 새 작업을 시작하기 전에 이 문서를 끝까지 읽으세요.
> 이 문서 + `docs/local-dev.md`(PC에서 작업하기) + `docs/deploy-pi.md`(파이에 올리기)가 프로젝트의 전부를 설명합니다.

## 1. 프로젝트 한 줄 요약

일행 여덟 명까지 함께 쓰는 여행 계획 PWA (처음에는 songlee=S, hoyabom=HB 둘의 것이었다). 브레인스토밍 칸반 보드 → 일자별 타임시트(05시 경계) 드래그 배치 → 지도 동선 → 지출/결산/통계 → AI 도우미(Claude, 추천·대화) → 드로우 보드(손그림·스티커·사진·컬러 보드·선택/리사이즈·PNG, M52a~M53). 라즈베리 파이 자가호스팅 + 자동 동기화.

## 2. 운영 현황 (M56부터 — 라즈베리 파이)

집 서버가 시놀로지 NAS에서 라즈베리 파이 4(Docker) + Cloudflare Tunnel로 바뀌었다. 설치와 운영 순서는 전부 `docs/deploy-pi.md`에 있다. **이 저장소는 공개다 — 실제 도메인, 집 네트워크 주소, 코드, 키를 어느 파일에도 적지 않는다.**

| 항목 | 값 |
|---|---|
| 주소 | 여행마다 도메인 하나. 도메인 → 세션 → 접속 코드의 표는 서버의 `config.php` `SITES`에만 있다 (`server/site.php`) |
| 보조 주소 | GitHub Pages `https://ls9702.github.io/claude01/` (백엔드 없음 — 화면 확인용) |
| 컨테이너 | `deploy/pi/`: PHP 8.3 + Apache 하나에 `dist/`와 `server/`. `127.0.0.1:8080`에만 열고 바깥은 터널만. 일반 사용자, 읽기 전용, 권한 0 |
| 파이의 폴더 | `/srv/trip-board/{config,data,archive,backups}` — 컨테이너는 언제 지워도 된다 |
| 비밀값 | `config/config.php`(`SITES`의 코드 · `ADMIN_TOKEN` · `ANTHROPIC_API_KEY`). git에도 zip에도 없다 |
| 누구나 보는 설정 | `config/bootstrap-config.json`(`requireCode` · `aiEnabled` · `googleMapsKey`) — 비밀값 금지 |
| 데이터 | `data/sessions/<id>/{data.json, data.backup.0~4.json, daily/, photos/, chats/<사람>/<대화>.json, session.json, profiles.json, notice.json, archive-settings.json, ai-rate.json}` |
| 사진 보관함 | `archive/<관리자가 정한 폴더>/<여행 id>/<이름>-<해시>.<확장자>` — 압축·리사이즈 없음. NAS가 가져가고, 확인된 원본은 3일 뒤 서버에서 지워진다. 약속은 `docs/archive-contract.md` |
| 배포 | zip을 풀고 `docker compose -f deploy/pi/compose.yaml up -d --build` |

**서버를 PHP로 둔 이유(M56에서 재 봤다).** Node·Caddy+fpm·FrankenPHP와 같은 조건으로 비교했다. 느렸던 것은 PHP가 아니라 Apache의 KeepAlive 설정이었고, 끄고 나니 넷의 첫 화면 속도가 모두 0.1초 안쪽이다. Node는 동시에 흐르는 답이 수십 개일 때 유리한데 쓰는 사람이 둘이다. 반대로 다시 쓰면 `data.php`의 잠금·409·백업·`{}` 보존 같은 약속을 옮기다 잃을 위험이 있다. 옮길 일이 생기면 `server/tests/server_test.py`의 `Saving`부터 통과시킬 것.

## 3. 기술 스택 / 저장소 구조

Vite 7 · React 19 · TS · Tailwind 4(CSS-first `@theme`) · zustand 5 · dnd-kit · Leaflet+OSM · idb-keyval · vite-plugin-pwa. 백엔드는 프레임워크도 DB도 없는 PHP이고, AI 절반만 공식 Anthropic SDK를 쓴다(`server/composer.json`).

```
src/
  types/models.ts        ← 데이터 계약 (schemaVersion 1 고정, 추가는 optional 필드만!)
  stores/                ← workspaceStore(모든 뮤테이션, run() 패턴)·uiStore·photoBlobs/photoGc·기기별 로컬 스토어들
  sync/                  ← settings·api·syncEngine(LWW merge, 409)·bootstrap(제로설정+주소이행)·photoSync·exportImport·backup·**session/sessionSwitch(세션 이름공간)·notice·access(접속 코드)**
  admin/                 ← adminApi(admin.php 클라이언트)·keyCheck (M46/M47)
  archive/               ← archiveFiles(순수 규칙)·archiveApi (M46)
  timeline/              ← dayWindow(05시 경계 핵심!)·layout·route·gap·today·dayLabel — 전부 순수함수+테스트
  ai/                    ← aiClient(ai.php)·**chatClient(chat.php, SSE)·chatText(답의 작은 마크다운)**·prompts·aiSettings — 키는 서버에만
  profile/               ← 일행 프로필 (자리 여덟: song/hoyabom/p3~p8)
  draw/                  ← simplify(RDP+양자화)·geometry(도형·맞힘·글자폭·스냅·스무딩)·transform(리사이즈·마퀴·복붙)·pages(이름·목록·겹침 순서)·limits(용량 경고)·tools(색 41·굵기·스티커·격자·지우개 크기)·**png(내보내기)** — 순수함수+테스트 (M52a~M53)
  components/            ← layout/trips/board/timeline/map/ai/**draw**/stats/common — 디자인 시스템은 index.css @theme + common/formStyles.ts
  stats/                 ← funds(적은 돈의 규칙: 정리·매월 횟수·예정)·tripStats(통계 탭의 숫자 전부) — 순수함수+테스트 (M65)
  utils/                 ← time·money·spend·colors·photos·flights·geo·url…
server/                  ← site.php(도메인→세션·접속 코드·원자적 쓰기 — 모두가 쓴다)·data·image·archive·admin·ai·chat·claude.php(Claude 호출·퓨즈)·config.sample.php·tests/
deploy/pi/               ← Dockerfile·compose·apache.conf·block-lan.sh·backup.sh·import-data.py
e2e/                     ← Playwright 스펙 + mock-api.ts(전 서버 계약의 인메모리 목)
scripts/                 ← pack.py(배포 zip)·gen-icons·gen-design-assets·subset-font
docs/                    ← local-dev.md(PC에서 작업)·deploy-pi.md(설치·운영)·HANDOFF.md(이 문서)·stats-spec.md(통계 탭 내역서)
```

## 4. 절대 규칙 (지금까지 전 마일스톤이 지킨 것)

1. **schemaVersion은 1로 고정** — 모델 변경은 additive optional 필드만. 기존 사용자 데이터가 절대 깨지면 안 됨.
2. **Playwright 1.56.1 고정** — 기대값이 이 버전의 크로미움에서 잰 것이라 올리지 않는다. 내 PC에서는 `npx playwright install chromium`으로 맞는 브라우저를 받는다. 클라우드 세션에는 이미 깔려 있으므로 받지 말고 `launchOptions.executablePath`를 `/opt/pw-browsers/chromium`으로 준 임시 설정으로 돌린다.
3. **하루 경계는 05시** (`timeline/dayWindow.ts`): 새벽(00~05시) 엔트리는 전날 창에 표시·집계. 일자 단위 UI는 반드시 windowed 트윈(daySpendWindowed 등) 사용, 달력 트윈은 결산/여행 범위용.
4. 병합은 엔티티 LWW + 톰스톤(30일 TTL) + 정렬배열 재조정 (`sync/merge.ts`). 사진 바이트는 워크스페이스 JSON 밖(별도 idb + image.php).
5. 완료 기준: `npm run typecheck && npm run build && npm run test && npm run test:server && npm run e2e` **전부 그린** 후에만 커밋. 현재 기준선: **단위 1811 / e2e 409 / 서버 83** (1.5. 그 전 1.4가 1808/404/83. 그 전 1.3이 1796/403/83. 그 전 1.2가 1780/400/83. 그 전 1.1이 1767/385/74. 그 전 1.0이 1683/363/74. 그 전 M61이 1664/344/68. 그 전 M60이 1658/342/67 — `tripSubset.test` 4건, `access`·`safety.spec` 3건, 옮기기 시험 3건. 그 전 M59가 1654/339/64 — `ux.spec` 7건. 그 전 M55가 1632/316 — `clipboard.test` 4건, `memo.spec` 복사 1건. M54가 1628/315 — `draw6.spec` 5건 추가, 단위는 그대로(기대값만 `pen`→`hand`). 그 전 M53-fix가 1628/310, M53-2가 1625/305, M53-1이 1590/293, M52b가 1544/282). (e2e는 `npm run preview`가 `dist/`를 그대로 내주므로 **돌리기 전에 반드시 `npm run build`** — 안 하면 옛 화면을 검사한다.)
6. 테스트ID·문구는 추가만(기존 것 변경 시 해당 스펙 최소 수정 + 커밋 메시지에 기록). 드래그 e2e는 스텝 이동+`--repeat-each` 재확인.
7. 커밋은 마일스톤 단위, 브랜치 `claude/mobile-macbook-session-sync-xs40tt`, PR 안 만듦. 모델명·세션 링크 외 AI 흔적을 저장소에 남기지 않음(커밋 트레일러는 기존 형식 유지).
8. 사용자 워크플로우 선호: **블록 단위로 Opus 서브에이전트에 위임**, 메인 세션이 검증·커밋. 큰 변경엔 적대적 검수 패스 추가. 완료 시 배포용 zip 패키지 제공(`npm run build && npm run pack`).
9. **매 배포(zip)마다 버전을 올린다.** 1.0부터 정식 버전이다. 화면 전체가 바뀌는 큰 변경은 `2.0`, 나머지는 `1.1`처럼 뒷자리. `src/patchNotes.ts` 맨 앞에 그 버전을 id로 한 회차를 사용자 언어로 추가하고 `package.json`의 `version`을 맞춘다(어긋나면 시험과 `pack`이 막는다). `v1`~`v31`은 베타 때의 안쪽 번호다.

## 5. 마일스톤 이력 (요약)

M0 스캐폴드 → M1 보드 → M2 타임라인+시트/항공편 마법사 → M3 지도 → M4 동기화+PWA → M5 Pages 배포 → M6 경로화살표+지출/코멘트 → M7 토론 기반 5기능(실행취소·오늘모드·백업넛지·결산·갭칩) → M8 QA 20버그픽스 → M9 디자인 시스템 전면 개편 → M10 사진 첨부 → M11 Gemini AI(프록시) → M12 목적지 센터링 → M13 2인 프로필 → M14 제로설정 부트스트랩 → M15 피드백4건(시트메뉴 버그 등) → M16(+검수 12건) 05시 경계+지출 요약바 → M17 AI 상세오류+카드만들기 → M18 모바일 헤더 압축+전역 타이포 수정 → M19 모바일 QA 10건 → M20 사진 자동 동기화+주소 자동 이행 → M21 메모 탭(여행별 카카오톡식 채팅 — `Workspace.memos` 소프트 삭제, 탭 5개) → M22 즉시 반영(메모 전송 즉시 푸시 + `?meta=1` 버전 폴링: 메모 탭 5초/그 외 30초/백오프) → M23 메모 QA(IME 조합 Enter 무시, 말풍선 롱프레스·우클릭 삭제 메뉴) → M24 사람 단위 안 읽음(`seenBy` 이름공간 키 `memo:`/`card:` — 메모 탭 배지·「여기까지 읽었어요」 구분선·카드 NEW 코멘트, `read/readState`) → M25 「필요 예산」 바(요약 바에서 지출을 걷어내고 **배치 단위** 계획 합계로: `sheetPlannedBudget`/`dayPlannedBudgetWindowed`/`sheetPlannedByColumn`/`unplacedPlan` + 기준·현지 두 통화 동시 표기 `dualAmount`) → M26 메모 클립보드 붙여넣기 + 백업 경고를 설정 시트로 → M27 지도 필터(`src/map/filter.ts` 순수 규칙: 범위 **전체 아이템/일정 전체/일자별(05시 창)/미확정** × 카테고리 = 범례 칩 하나, 선택은 `stores/mapFilterPref`로 기기별 기억) → M28 AI 장소 검색(`ai/aiPlaces.ts` 프롬프트·스키마·파서 + `map/placeSearch.ts`의 `searchPlacesSmart`: AI 켜져 있으면 Gemini에 먼저 묻고 — 「츠텐카쿠」→通天閣 현지 표기까지 결과 줄에 — 꺼짐·오류·429·빈 결과면 **자동으로 Nominatim**. 서버 변경 없음: 기존 `ask` kind + 스키마, 빈손일 때만 grounding 1회 재시도) → M29 할 일 체크리스트(`BoardColumn.todo?`/`Card.doneAt?` additive, `src/todo/` — 보드 카드 체크박스·카테고리 편집의 체크리스트 토글·하이드레이션 후 「할일」 이름 자동 채택(`adoptTodoColumns`, 명시적 false 존중)·일정 탭 「할 일 N」 버튼→TodoSheet 양방향 체크) → M30 서버 일 단위 백업(data.php `daily_snapshot`: 그날 첫 저장 직전 상태를 날짜별 보관·30일, 최선노력 — **서버 파일 변경이라 NAS에 api/data.php 교체 필요**) → M31 필요 예산 바에 지출 복귀 + 숙소 셈법(요약 바가 계획 옆에 **이미 낸 돈**을 뒤에·작게·0이면 없이 표시하고 카테고리별 팝오버가 둘 다 카테고리별로 쪼갬 — 계획은 배치 단위(M25) / 지출은 카드 단위(M6 `sheetSpend` 재사용), 좁은 폭에서는 지출이 팝오버로 물러남(390px 실측). 여기에 `BoardColumn.budgetOnce?` additive 필드: 숙소처럼 여러 날에 걸쳐도 결제가 한 번인 칸은 예산을 **시트마다 한 번**만 세고 그 한 번은 가장 이른 창에 붙음 — 새 여행의 🏨 숙소 칸은 켜진 채 태어나고, 이름이 숙소/호텔/hotel인 기존 칸은 `board/budgetOnce.ts`의 자동 이행이 한 번만 올려 주며, 카테고리 편집의 두 번째 토글로 끌 수 있음) → M32 지출 리포트(`report/spendReport.ts` + `SpendReportSheet` — 일정 탭 「리포트」 버튼(+좁은 폭은 예산 바 팝오버의 「전체 리포트 보기」)이 여는 엑셀형 표 두 장: 카테고리별 카드 단위 내역/소계/합계, 일자별(숙소·✈️항공권은 최상단 1회 고정) + 지출·예산·총액. 합계는 요약 바 함수 재사용이라 항상 일치, 미확정 제외) → M33 트레이 재배치 버그 수정(모바일 트레이가 미배치만 보여줘 한 번 놓은 카드를 다시 놓을 수 없던 문제 — 배치된 카드가 미배치 뒤에 반 톤 낮게 📅 배지째로 남아 드래그·탭 재배치 가능) → M34 일정 휴지통(배치된 블록을 끌 때만 danger 톤 바가 떠서 — 폰은 탭 바 바로 위(`bottom-[calc(3.5rem+safe)]`, 트레이는 덮어도 됨), 데스크톱은 창 맨 아래 — 거기 놓으면 그 **배치 하나만** 일정에서 빠지고 카드는 보드에 그대로 남음. `dnd/planDnd.ts`에 `TRASH_DROPPABLE_ID`·`resolveEntryDrop`·`planPointerPriority`(바가 그리드 **위에** 떠 있어 히트 테스트가 늘 「휴지통+일자 칸」 둘을 주므로 우선순위를 순수함수로 못박음), 삭제·실행취소는 엔트리 상세 시트의 삭제와 **같은** `stores/entryDelete.deleteEntryWithUndo` 하나를 공유. `fixed`라 나타나도 그리드를 밀지 않음 — 드롭 타깃이 손가락 밑에서 움직이는 사고 방지) → M35 좌표 정밀화+위치 확인(`map/refine.ts` — AI 후보의 **현지명을 Nominatim에 되물어** 3km 이내 히트에 좌표 스냅(`searchPlacesRefined`, 검색당 6요청 상한·세션 캐시·실패는 조용히 AI 좌표 유지, `✓ 지도 확인됨` 표시). 카드 편집의 위치 줄에 「위치 확인」 → 읽기 전용 미니맵(카테고리 핀·주소·좌표) + 「Google 지도에서 열기」) → M36 위치 재정비(`map/locationAudit.ts` + `LocationAuditSheet` — 설정 시트 맨 아래 조용한 링크(AI·활성 여행 필요, 이유는 줄 아래 한 마디): 활성 여행의 위치 카드를 순차 스캔(취소 가능, 카드당 후보 3·OSM 3, OSM 확정 좌표만 제안) → 현재↔제안 거리 목록(30m 미만·3km 초과·실패는 제외 구역) → 체크 선택 일괄 적용(좌표만, 주소 유지) + 배치 실행취소 「위치 N곳 재정비됨」) → M37 좌표 정확도 두 갈래 — **①주소 경유 스냅**: M35의 이름 스냅에는 「OSM에 그 가게가 없으면 모델의 기억 좌표가 표시 없이 남는다」는 구멍이 있었다(신고: 잇푸도 난바점이 구글 지도와 수백 m 차이). `map/refine.ts`에 두 번째 계단을 둬서, 이름으로 못 찾은 **앞 두 후보**(`ADDRESS_FALLBACK_CANDIDATES`)에 한해 grounded AI 한 번으로 좌표가 아닌 **정식 주소**를 되묻고(`ai/aiPlaces`의 `aiPlaceAddress`·`buildAddressPrompt`·`parseAddressAnswer`, 프롬프트 마커 `주소 확인 장소:`) 그 주소 문자열을 Nominatim에 넣어 같은 3km 안이면 스냅(`refinedBy:'address'` — 화면은 「✓ 지도 확인됨」 그대로, 줄에 `data-refined-by`). 실패·모름은 전부 조용히 AI 좌표 유지. 예산은 M35의 검색당 6요청을 그대로 나눠 쓴다(후보당 이름 2 + 주소 1). M36 훑기는 같은 기계를 부르므로 그대로 따라오되 카드당 grounded 1회(`AUDIT_ADDRESS_CANDIDATES`)이고, 429는 `proposeLocation`이 다시 던져 기존 fatal 정지가 받는다. **②좌표·링크 붙여넣기**: `map/coordInput.ts`의 `parseCoordInput`이 검색창 입력을 순수 함수로 읽어 좌표(`34.6659, 135.5013`)나 구글 지도 전체 주소(`!3d!4d` → `q=`/`query=` → `ll=`/`center=` → `@` 순, 0,0·범위 밖 거절)면 엔진을 통째로 건너뛰고 「좌표로 지정」 줄 하나를 띄운다 — 고르면 그 자리에 정확히 꽂히고 주소는 손 핀과 같은 `pinAddress` 표기(`위도, 경도`). 단축 링크(`maps.app.goo.gl`)는 브라우저에서 펼 수 없으므로 「단축 링크는 열어서 주소창의 전체 주소를 복사해 주세요」 한 줄로 말한다) → M38 일정표 직선거리 칩 제거(사용자 요청 — 그리드의 「직선 N km·시간이 부족해요」 갭 칩 삭제. `timeline/gap.ts`는 AI 일정 검토 프롬프트가 계속 쓰므로 유지, 지도 경로의 직선 표기도 유지, 해당 e2e 1건 삭제로 기준선 155→154) → M39 배치 카드 메모(기존 `TimelineEntry.note`를 엑셀 메모처럼 표면화 — 메모 있는 블록 우상단 접힌 종이 모서리 표시(`entry-note-mark`, ink/70)·호버 툴팁 미리보기(`timeline/entryNote.noteHint`), 편집은 엔트리 상세의 「메모」 그대로(자동 확장 textarea, `updateEntryNote`: 빈 값이면 키 제거·불변 시 no-op). 배치마다 독립 — 같은 카드 두 번 배치 = 메모 두 개. 모델 무변경. +entrytrash 모바일 터치 스펙 부하 안정화: 활성화 전 8px 이내 꼼지락+재시도, 실행취소 클릭은 M15식 dispatchEvent 재시도) → M40 시트 복제+패치노트(시트 ⋯ 메뉴 「복제」 — `duplicateSheet`: 일자·배치(메모 포함)·항공편 레그 깊은 복사, ✈️ 카드는 여행 공유라 참조 유지(한쪽 항공편 재편집이 다른 쪽을 못 깨뜨림, 테스트 고정), 이름 `(복사 N)` 순수 픽커. `src/patchNotes.ts` + `PatchNotesButton`(🎁): 데스크톱 유틸존+일정 제외 각 뷰 모바일 헤더, 새 패치면 중립 점 배지(`trip-board/patch-seen`), §4 규칙 9 신설) → M41 시트별 구글 지도 + 배치 위치 보정(`Sheet.mapEngine?: 'google'` additive — **없으면 OSM**이라 기존 시트는 전부 그대로. 새 시트 마법사와 ⋯ 메뉴 「복제」가 지도를 한 번 묻고(구글 키가 있는 기기에서만 그 줄이 보인다), `duplicateSheet(sheetId, engine?)`는 안 주면 원본을 따라간다. **렌더러만 갈린다**: 지도 탭의 「표시」가 고른 일정표가 구글 시트이고 범위가 그 일정표를 읽는 범위(일정 전체·일자별)일 때만 `GoogleMapView`가 서고, 전체 아이템·미확정·OSM 시트는 Leaflet 갈래를 **한 글자도 건드리지 않은 채** 그대로 쓴다. 무엇을 그릴지는 여전히 `map/filter.ts`·`timeline/route`가 정하므로 두 지도가 다른 답을 말할 수 없다 — 카테고리 색 핀·일자 색 동선·화살표(`icons: FORWARD_CLOSED_ARROW, repeat 80px`)·필터 바뀔 때만 fitBounds까지 같은 규칙. npm 의존성 0: `map/googleLoader.ts`가 script 태그 하나를 심고(`v=weekly&language=ko&libraries=marker,places&loading=async`), AdvancedMarkerElement가 요구하는 map id는 `DEMO_MAP_ID`(어떤 키로도 되는 문서화된 값, 나중에 클라우드 스타일 ID로 상수 하나만 교체). 키는 `bootstrap-config.json`의 `googleMapsKey`가 주고 기기의 `trip-board/gmaps-key`에 앉는다(`map/gmapsKey.ts`) — **키가 없으면 구글 시트도 조용히 OSM**으로 그리고 한 줄로 말한다(로더 실패도 같은 자리로). 그리고 **배치 시 위치 보정**: 구글 시트에 카드를 놓으면(드래그·탭 둘 다) 배치가 끝난 **뒤에** Places Text Search(New)로 카드 제목을 한 번 물어, 카드에 위치가 없거나 50m 넘게 다를 때만 두 핀을 담은 미니 지도 + 「기존 위치와 250m 차이」 + 「다른 시트와 지도에도 적용됩니다」 경고를 띄운다(`map/placeFix.ts` 순수 규칙, `stores/placeFixQueue` 길이 1 최신 우선, `PlaceFixHost`가 앱 껍데기에 하나). 결과 없음·오류는 팝업 없이 조용. e2e는 `window.__tripBoardFakeGoogle` 이음매에 `e2e/fake-google.ts`를 심어 **진짜 배선**(어떤 Polyline 옵션으로 불렀나, fitBounds를 불렀나, searchByText에 무엇을 넣었나)을 확인한다. SW: `bootstrap-config.json`을 navigateFallbackDenylist에 추가(직접 열면 index.html이 오던 자리), 구글 호스트는 runtimeCaching에 **일부러 없다**) → M42 내 위치+실경로+길찾기(지도 「내 위치」 버튼: watchPosition 파란 점+정확도 원, 가시성 연동 중단/재개, 양 엔진 공통(`map/geolocate.ts`). 구글 시트 일자별 보기: Routes v2 `computeRoutes`(`map/googleRoutes.ts` — TRANSIT→WALK 폴백, 다리당 세션 1회 캐시+null 기억, **`routingPreference` 금지**(TRANSIT에서 400, 테스트 고정))로 구간 실경로+소요시간 칩(`data-mode`), 실패 다리는 점선 유지. 핀 팝업(양 엔진)·엔트리 상세에 「길찾기」 = 구글맵 앱 딥링크(`map/directions.ts`, 일자별 활성 시 이전 정거장 origin). 폴리라인 디코더 자작(무의존), 패치노트 v11) → M43 주변 맛집(구글 시트 지도 **왼쪽 위** 🍜 토글 하나로 켜지는 참고 층 — 카드 핀·동선·필터는 이 레이어를 전혀 모르고, 끄면 통째로 사라진다. 출처가 둘이다: ①**큐레이션** `src/data/gourmet.ts`(타입 + 배열뿐, **로직 0** — 조사 에이전트의 전체 목록으로 통째 교체 가능. **좌표를 일부러 안 든다**: 손으로 적은 좌표는 늙으므로 `${localName} ${area}`로 Places Text Search를 **집당 기기 평생 한 번** 물어 `trip-board/gourmet-cache`(`localStorage`, 키가 `<판>:<엔트리 id>`라 판을 올리면 옛 줄이 조용히 버려진다)에 {lat,lng,address,googleRating,googleRatingCount,reservable?,placeId?,cachedAt}를 적는다. 순차·중단 가능(토큰), 진행은 「맛집 정보 불러오는 중 12/48」, **실패는 캐시하지 않아** 다음 활성화에서 다시 묻는다) ②**구글 실시간** `searchNearby`(New). **이중 필터**: 지금의 구글 평점이 4.3 미만이면 큐레이션이어도 감춘다(모르는 평점도 감춤) — 타베로그는 조사 스냅샷이라 늙지 않으므로 판정에 쓰지 않는다. 갈래→타입 표(`src/gourmet/nearby.ts`)는 구글이 이름을 가진 셋만 쓴다: 초밥 `sushi_restaurant`·라멘 `ramen_restaurant`·디저트 `dessert_shop`. **카츠·오코노미야키는 Places (New)에 타입이 없어**(`tonkatsu_restaurant`·`okonomiyaki_restaurant` 둘 다 존재하지 않는다) 현지어 키워드(`とんかつ`/`お好み焼き`) Text Search + `minRating: 4.3`으로 간다(`searchNearby`에는 `minRating`이 없다). 그래서 다섯 갈래를 다 켜도 한 번에 나가는 호출은 **최대 3개**이고, nearby가 400으로 떨어지면 그 갈래들도 키워드로 한 계단 내려간다. **지도를 미는 것만으로는 아무 호출도 안 나간다** — 켤 때 한 번 + 「이 지역에서 다시 검색」뿐이고 (중심 반올림, 갈래) 쌍은 세션 캐시. 패널은 둥근 버튼 둘 **아래**(`top-[9.5rem]`)에서 시작하고 팝업이 열리면 물러난다(390px에 둘을 세울 자리가 없다). 칩 = 장르 5(멀티)·예약 3·소스 3, 선택은 `stores/gourmetPref`로 기기별 기억(레이어를 켠 상태는 기억하지 않는다 — 켜는 순간 돈이 나간다). 핀은 24px 흰 원 + 갈래 이모지, 큐레이션만 금색 링(`gourmet-pin`, data-source/genre). 팝업(`gourmet-popup`)은 이름·장르·지역·「⭐ 구글 4.7 · 타베로그 3.7」/「(구글만)」·예약 세 갈래·한 줄 메모 + 「보드에 카드로 추가」(`matchColumn(columns,'식사')` 재사용 — 정확→느슨→첫 칸, `addCard`가 위치까지 한 번에 받으므로 카드 하나로 끝나고 메모는 평점 한 줄)·「구글 지도 앱에서 보기」(`map/directions.placePageUrl` — `query=<현지 상호>&query_place_id=<placeId>`라 폰에서 그 **가게 시트**가 바로 열린다)·「길찾기」(M42 그대로). `googlePlaces.ts`는 M41의 세 필드 검색을 건드리지 않고 형제 셋을 더했다(`GOURMET_FIELDS` = 기존 셋 + rating·userRatingCount·id·types; **`reservable`은 더 비싼 등급이라 일부러 뺐다** — 조사값이 그 자리를 채우고 구글 줄은 「예약 정보 없음」). e2e는 `fake-google.ts`에 질의별 canned 답(`__tripBoardFakeGooglePlacesByQuery`)·`searchNearby` 기록·`getCenter`·응답 지연(`__tripBoardFakeGoogleDelayMs`, 기본 0)을 **추가만** 했고, 스펙이 조사 데이터를 검사하지 않도록 이음매를 하나 더 뒀다: `src/gourmet/entries.ts`의 `gourmetEntries()`가 `window.__tripBoardGourmetEntries`를 호출 시점에 보고 있으면 그 목록을, 없으면 `GOURMET_ENTRIES`를 쓴다(번들 3줄, 로더·라우트와 같은 철학). `e2e/gourmet.spec.ts`는 자기 여섯 줄을 심어 배선만 확인하고, 마지막 한 건만 진짜 배열을 import해 「아무것도 안 심으면 조사 배열 첫 줄을 조회한다」를 못박는다 — 그래서 조사 배열이 통째로 갈려도(11줄→127줄, id 전부 변경) 스펙은 저절로 따라간다. 패치노트 v13) → M44 구글 우선 지오코딩(카드 위치 검색의 좌표 **원천**을 구글로 — M28~M37의 「AI로 이름을 얻고 OSM에 되물어 좌표를 조인다」에는 **OSM 색인에 없는 가게**라는 구멍이 있었고(신고: 「마루하치 슈퍼 난바점」이 찾을 때마다 다른 자리), 그 구멍에서는 모델의 기억 좌표가 표시 없이 남았다. M41의 구글 키가 그 색인을 여니 계단을 하나 위에 얹는다: `map/placeSearch.searchPlacesSmart`가 **구글 → AI → OSM** 세 계단이 되고, 첫 계단이 답하면 아래는 부르지 않는다(`source:'google'`). 새 조각은 둘뿐이다 — `googlePlaces.searchPlaceSuggestions`(M41의 세 필드 그대로, `maxResultCount` 5, `language:'ko'`, 목적지 좌표로 `locationBias`; 실패를 **던져서** 「못 찾음」과 「못 물음」을 부르는 쪽이 가르게 한다)와 `map/googlePlaceLookup.ts`(키 확인 + 로더 + 한 줄 변환: `refinedBy:'google'`·주소를 `locality`에 실어 카드 주소가 「이름, 정식주소」가 된다). **구글 결과는 보정을 지나지 않는다** — `searchPlacesRefined`의 조건이 이미 「AI에서 온 것일 때만」이라 코드는 한 줄도 안 늘었고, 이유는 「원본을 사본으로 바꾸지 않는다」. 키 없는 기기(Pages·부트스트랩 없는 배포)는 한 글자도 안 달라진다(`hasGoogle()`이 false면 부르지도 않는다). 구글이 못 찾거나 못 불렸는데 AI가 답한 화면에만 `GOOGLE_FALLBACK_NOTES` 한 줄이 붙는다 — OSM까지 내려간 화면에는 기존 `FALLBACK_NOTES`가 이미 「어디 결과인지」를 말하므로 한 줄에 사과를 두 개 담지 않는다. **위치 재정비(M36)**도 같은 원천으로: `locationAudit.ProposeDeps.googleSearch?`가 주어지면 그 길**만** 쓰고(구글이 모르면 「제안 없음」 — 이 도구의 첫째 규칙이 「모델의 기억을 다시 넣지 않는다」이므로 AI로 되돌아가지 않는다), 없으면 M36~M37 그대로. 설정의 게이트는 「AI **또는** 구글 키」로 넓어졌고 키가 있는 기기만 안내 한 줄이 바뀐다. 좌표 붙여넣기·손 핀(M37)과 배치 보정 팝업(M41)은 무변경) → M45 모바일 실사용 6건(**①「수정」 토글** — 「살짝 클릭 했는데 시간 조절이 됨」의 원인은 `EntryBlock`의 리사이즈 손잡이가 날 포인터 이벤트라 활성화 거리가 0인 것. 문턱을 두는 대신 **모드**를 둔다: `stores/timelineEdit.ts`(기본 꺼짐, `trip-board/timeline-edit`, 꺼짐은 키를 지운다) + 일정 헤더의 `timeline-edit-toggle`(`data-on`), 꺼져 있으면 손잡이를 **렌더하지 않는다**(리스너 미부착). 이동·탭·휴지통은 그대로 — 그 셋은 8px/250ms 문턱을 가진 제스처다. 헤더 폭 실측 결과 버튼 하나(48px)가 320/360px에서 페이지를 가로로 밀어서 `REPORT_NEEDS_PX`를 360/424 → **408/472**로 올리고(리포트가 한 칸 먼저 물러난다 — 두 번째 문은 M32의 예산 바 팝오버) 「수정」 자신도 `EDIT_NEEDS_PX = 344` 아래에서는 물러난다 **②드롭 자석** — `timeline/dropSnap.snapDropMin`(30분 격자)을 `PlanDndContext.resolveDrop`이 `dropTarget` **앞에서** 한 번 건다. 창의 시작이 05:00이라 오프셋 격자와 시계 격자가 같은 선 위에 있어 새벽 드롭도 :00/:30이고, 30의 배수는 15의 배수라 스토어의 `snapMin`이 다시 움직이지 않는다. 시트·상세의 ± 스테퍼는 15분 그대로 — 그 손가락은 정확하다 **③맛집 핀 가시성** — 24→32px, 테두리 잉크 2px, 그림자 강화, 그리고 핀 **아래** 「AI추천」 알약(`gourmet-pin-label`, 두 출처 공통). 바깥 묶음이 하나 생겼지만 데이터 속성·클릭은 전부 그 묶음이 들어 `[data-spot-key]` 배선은 그대로 **④맛집 패널 접기** — `gourmet-panel-toggle`. 접으면 `gourmet-panel`이 「주변 맛집 N곳」 알약 하나로 줄고(같은 testid, `data-collapsed`), 핀은 **접힘과 무관**하다. `stores/gourmetPref`에 `trip-board/gourmet-panel` 한 줄 추가(기본 펼침) **⑤맛집 로딩 속도** — 큐레이션 해석을 `gourmet/pool.runPool`(동시 폭 6, 워커는 만들어진 순서대로 칸을 집으므로 **첫 요청은 언제나 첫 줄의 것**, `stop`으로 중단, 진행은 완료 기준)로, 라이브 쿼리(nearby + 키워드)는 `Promise.all`로. `gourmet/cache.ts`는 **이미** 캐시된 항목을 재조회하지 않으므로(캐시에 있는 집은 `pending`에 아예 안 들어간다) TTL을 두지 않았다 — 두면 호출이 늘 뿐이다 **⑥모바일 지도 최대화** — `<640px`에만 `map-fullscreen`/`map-fullscreen-exit`(지도 왼쪽 위, 「내 위치」와 반대쪽). `map-root`가 `fixed inset-0 z-[45]`로(탭 바 z-40 위, 시트 z-50 아래) 커지고 `isolate`는 두 자세 모두에 남는다. Leaflet은 `MapReady`의 기존 `ResizeObserver`가 그대로 따라오고, 구글은 `GoogleMapView`에 같은 계약의 `ResizeObserver` + `maps.event?.trigger(map,'resize')`를 새로 달았다. 상태는 저장하지 않는다(세션). 패치노트 v14) → M45-fix 안드로이드 탭 바(신고: 안드로이드 크롬에서 **일정 탭에 들어가면 하단 탭 바가 통째로 사라지고 스크롤로도 안 돌아옴** — iOS·데스크톱·에뮬레이션(Pixel 7 뷰포트)에서는 재현 안 됨. 원인 판정: `TabBar`는 조건부 렌더가 없고 일정 탭에 그것을 덮는 요소도 없으므로, `position:fixed` + `backdrop-filter` 요소가 합성 레이어 많은 콘텐츠(일정 그리드의 sticky+블러) 위에서 페인트되지 않는 안드로이드 크롬 렌더링 버그로 결론. 수정: 폰의 아래쪽 바를 **불투명 `bg-surface`**로(블러 코드 경로 제거), `lg`의 위쪽 바(데스크톱)만 기존 반투명+블러 유지. 패치노트 v15) → M46 세션 다중화 + 관리자 전환 + 사진 보관함(**한 주소, 여러 워크스페이스, 관리자가 고른 하나를 전원이 본다**. 서버 저장 구조가 `DATA_DIR/sessions/<id>/{data.json,daily/,photos/,session.json}` + `DATA_DIR/active.json`으로 한 단계 깊어졌고, **업그레이드 후 첫 요청이 옛 `data.json`·`photos/`를 `sessions/default/`로 rename 한 번**(같은 볼륨·멱등·`.migrate.lock`) 옮긴다 — NAS에서 손댈 것은 없다. `?meta=1`과 워크스페이스 GET에 `"session"`이 additive로 붙고, **가장 중요한 것은 오염 방지**다: 클라이언트의 PUT·사진 업로드가 `X-Session`을 싣고 서버가 불일치를 **409 `session_changed`**로 거절한다 — 전환 직후 옛 탭이 옛 워크스페이스를 새 세션에 덮어쓰는 사고를 클라이언트가 아니라 **서버가** 막는다(헤더 없으면 구버전 클라이언트로 보고 활성 세션 처리). 클라이언트는 `sync/session.ts`(순수: id 정규식·`workspaceStorageKey`)와 `sync/sessionSwitch.ts`(idb 이름공간 교체)로 따라간다 — **`default`는 예전 키 `trip-board/workspace` 그대로**라 최초 이행 코드가 아예 없고, 다른 세션은 `trip-board/workspace:<id>`다. 전환은 **절대 병합하지 않는다**: 옛 상태는 옛 키에 그대로 남고(유실 0) 새 세션은 그 세션의 로컬 사본이나 **빈 워크스페이스**에서 시작해 서버에서 하이드레이션한다. `server/admin.php` 신설(`X-Admin-Token`·`hash_equals`, config.php의 `ADMIN_TOKEN` — 두 사용자가 다 가진 SYNC_TOKEN과 **일부러 분리**): list·create(소문자·숫자·하이픈 화이트리스트라 `..`이 존재할 수 없다)·rename(표시명만, **id는 불변** — 경로이자 모든 기기가 적어 둔 이름이다)·activate·보관함 폴더. **삭제는 만들지 않았다** — 되돌릴 수 없는 파괴는 File Station의 몫(백로그). 설정 시트 맨 아래 「관리자」 조용한 링크(위치 재정비와 같은 톤) → 비밀번호(메모리+`sessionStorage`, **localStorage 금지**) → 관리자 시트. 그리고 **사진 보관함**: `server/archive.php`(`X-Sync-Token` — 두 사람 다 올린다) POST 원본 바이트 그대로, **압축·리사이즈 없음**(카드 사진의 정반대), 확장자 화이트리스트 jpg/jpeg/png/heic/heif/webp(**동영상은 일부러 제외** — 수백 MB에 이어받기가 없다), 파일명 재구성 + 중복 시 타임스탬프, PHP 업로드 상한 초과는 한국어 안내. 클라이언트는 데스크톱 탭 바 유틸 존·모바일 여행 탭 헤더의 📤 버튼(동기화 미설정이면 숨김) → 시트에서 multiple 선택·순차 업로드·`n/N`·결과 요약) → M47 관리자 확장 6종 + 호버 메모(**①백업 복원** admin.php `backups`/`restore` — M30이 1년째 채워 온 `daily/`를 그대로 읽고, 복원 직전 상태를 `daily/` **밖의** `pre-restore-<ts>.json`으로 남긴 뒤 잠금 잡고 원자적으로 쓴다. **버전은 앞으로만 간다**(기존+1): 되돌렸다고 번호를 낮추면 이미 최신인 폰은 복원을 영영 모른다. 여기에 `restoredAt` 도장 하나를 더했다 — 평소의 LWW 병합이라면 각 기기가 「지운 적 없는」 엔티티를 복원 상태 위에 되얹으므로, 도장이 자기가 마지막으로 처리한 것보다 새로우면 클라이언트가 **통째로 채택**한다(`syncStore.lastRestoredAt`에 영속, 한 번만) **②세션 보관 + 내보내기** `session.json`의 `archived` 플래그 → data.php·image.php의 쓰기가 **423 locked**(한국어 사유), 클라이언트는 편집을 막지 않고 조용한 배너 한 줄로 말한다(`session-locked-banner`). `?action=export&id=`는 서버 봉투 `{version,updatedAt,data}`를 그대로 내려 줘 **설정 → 가져오기로 그대로 복원**된다(`deserializeBackup`이 이미 읽는 형식이라 두 번째 백업 포맷을 만들지 않았다) **③용량 대시보드** list 응답의 세션별 데이터/사진 용량 + 보관함 폴더 용량 + `disk_free_space`, 디렉터리 순회는 **60초 캐시 파일**(`.usage-cache.json`)로 묶어 액션마다 다시 걷지 않는다 **④공지** `DATA_DIR/notice.json` → `?meta=1`에 additive → 모든 탭 상단(`PersistBanner` **아래**: 저장 실패는 지금 데이터가 사라진다는 뜻이고 공지는 읽어 두라는 뜻이다)에 중립 톤 한 줄 + 닫기. 닫음은 기기별이고 **글자 기준**이다 — 같은 문장이 다시 올라오는 것은 새 소식이 아니고, 문장이 바뀌면 새 소식이다(`sync/notice.ts`) **⑤프로필 관리** `sessions/<id>/profiles.json` → meta로 전달. **id(`song`/`hoyabom`)는 절대 바꾸지 않는다** — 모든 카드·코멘트·영수증·`seenBy` 키에 박혀 있다. 바꿀 수 있는 것은 **표시 이름과 이모지 아바타뿐**이고, `resolveProfile(id, overrides)`가 오버라이드 없으면 `PROFILES[id]` **그 객체**를 돌려주므로 기존 세션·기존 화면·기존 e2e 문자열이 한 글자도 안 변한다(워크스페이스 밖 메타 파일이라 schemaVersion 무관) **⑥키 점검** ai.php의 기존 `?ping=1` 재사용 + 이 기기의 구글 키로 **실제 로더 성공까지** 확인(키가 있는데 거부되는 경우가 진짜 잡고 싶은 실패다) + archive.php `?check=1`(폴더 존재·쓰기 가능). ✓/✗ 세 줄 **⑦카드 호버 메모**(관리자와 무관) `(hover:hover) and (pointer:fine)`에서만, 보드 카드는 `card.memo`·일정 블록은 `entry.note`(M39)를 300ms 뒤 옆에 띄운다. 자리 계산은 `utils/hoverPopover.placeHoverPopover` 순수 함수(오른쪽 우선 → 안 맞으면 왼쪽 → 그래도 안 되면 창 안으로 clamp)이고 팝오버는 보이기 전에 한 번 측정해 배치한다. 터치는 `pointerType:'touch'`를 무시해 **변경 0**. M39가 `title=`에 붙여 뒀던 메모 줄은 팝오버로 **대체**했다 — 같은 블록에 툴팁이 둘 뜨는 것을 피하려고 `title`은 M39 이전처럼 카드 이름과 시각만 말한다(`e2e/entrynote.spec.ts`의 그 한 건을 최소 수정). 패치노트 v16) → M48 메모 표식 탭(**폰에서 메모를 빨리 보는 길**. M47의 호버 미리보기는 `(hover:hover) and (pointer:fine)`에서만 살고 폰에는 그 조건이 없다. 그렇다고 새 제스처를 낼 자리도 없다 — 카드/블록의 탭은 편집·상세이고 롱프레스 250ms는 드래그다. 그래서 **「메모가 있다」고 말하는 표식 자신을 탭 타깃으로** 만든다: 일정 블록은 M39의 접힌 모서리를 32px짜리 투명 버튼(`entry-note-tap`)이 감싸고(자국 `entry-note-mark`은 9px·`pointer-events-none` 그대로라 보이는 것은 한 픽셀도 안 달라진다), 보드 카드는 **메모 줄 끝에 32px짜리 📝 표식**(`card-note-mark`)이 선다. 처음에는 메모 줄 **전체**를 탭 타깃으로 삼았는데(카드에 이미 있던 표시를 쓴다는 뜻에서), 그 줄이 카드 한가운데를 가로지르는 탓에 **카드 가운데를 눌러 카드를 여는 길이 막혔다** — `gourmet.spec.ts`의 「보드에 카드로 추가」가 그 자리를 정확히 밟아 잡아 줬다. 표식은 줄 끝 하나로 족하다. 칩 줄에 📝 칩으로 넣지 않은 이유는 따로다: 칩은 우선순위대로 ＋N으로 접히는 자리(사진 칩이 늘 먼저 접힌다)라 정작 바쁜 카드에서 표식이 사라진다. 어느 쪽이든 **카드 높이는 그대로**다(32px 버튼의 위아래 9px를 마진으로 되돌린다). 호버와 탭은 `useHoverNote` **한 상태**를 쓴다: 탭으로 연 것은 `pinned`이라 포인터가 떠나도 남고(데스크톱에서 표식 클릭으로 고정 열람하는 것이 보너스로 따라온다), 바깥 `pointerdown`·스크롤(버블하지 않으므로 capture)·resize·같은 표식 재탭에 닫히며, 모듈 전역 슬롯 `openNote` 하나가 「한 번에 하나」를 지킨다(카드 스무 장이 훅을 하나씩 들고 있어 컴포넌트 안에서는 표현할 수 없다). 표식 버튼이 pointerdown·mousedown·touchstart 셋을 멈춰 세우므로 dnd 센서(MouseSensor 8px·TouchSensor 250ms)는 깨어날 기회가 없고 본체의 onClick도 열리지 않는다. 팝오버의 `pointer-events`는 호버면 `none`(유리 — 밑의 카드를 막지 않는다) 탭이면 `auto`인데, 폰에서는 팝오버가 자기를 낳은 카드 위에 겹치므로 통과시키면 「닫으려는 탭」이 그 카드를 열어 버린다. 자리 계산은 `utils/hoverPopover`를 **한 줄도 안 고치고** 재사용했다(390px 케이스 단위 테스트 2건만 추가 — 양쪽 다 안 맞으면 창 안으로 밀어 넣는 규칙이 이미 있었다). e2e는 `notetap.spec.ts` 2건 추가, `hovernote.spec.ts` 무변경, `entrynote.spec.ts`는 M48이 뒤집은 계약 한 줄(「자국을 눌러도 상세가 열린다」)만 블록 본체 클릭으로 바꿨다. 패치노트 v17) → M49 우리 맛집(**M43이 「남이 추천해 준 곳」이라면 이 층은 「우리 부부가 고른 곳」이다.** 그래서 구글에 물을 것이 하나도 없고, 데이터가 레이어가 아니라 **워크스페이스의 카드**로 산다. 세 조각이다.

**①상설 「맛집」 칸** `BoardColumn.gourmet?: boolean` additive(`todo?`(M29)·`budgetOnce?`(M31)와 **같은 삼항 규칙** — 없으면 평범한 칸, 명시적 `false`는 사람이 끈 것). `SEED_COLUMNS`에 여섯 번째 줄(🍚 맛집, orange)이 **맨 뒤에** 붙었고, 기존 여행은 하이드레이션 뒤 `board/gourmetColumn.adoptGourmetColumns()`가 받는다 — 앞의 두 이행과 다른 점은 한 걸음이 더 있다는 것이다: 이름이 「맛집」인 칸이 있으면 플래그만 켜고, **없으면 칸을 하나 만든다**(M49 이전에는 그 칸이 존재한 적이 없다). 판정은 여행 단위로 하나뿐이다 — 「그 여행의 어느 칸이든 `gourmet`을 이미 들고 있으면 손대지 않는다」. 그래서 멱등이고, 두 기기가 각자 돌려도 같은 값을 쓴다. 칸을 **지워 버리면 다음 로드에 돌아온다**(상설 칸의 뜻이 그것이다); 정말 원하지 않으면 카테고리 편집의 세 번째 토글(`column-gourmet-toggle`)로 끄면 `false`가 남아 아무도 손대지 않는다. **matchColumn 조정**: M43 팝업의 「보드에 카드로 추가」가 `pickGourmetColumn(columns) ?? matchColumn(columns,'식사')`가 됐다 — 첫 계단은 **이름이 아니라 플래그**로 찾으므로 칸 이름을 「먹킷리스트」로 바꿔도 따라오고, 없으면 M43 그대로 식사→느슨→첫 칸이다.

**②카드 장르** `Card.gourmetGenre?: string` additive(유니온이 아니라 `string`인 이유는 `CardExpense.by`가 그런 이유와 같다 — 이 계층이 `gourmet/`를 몰라야 하고, 모르는 값은 화면에서 「장르 없음」으로 접힌다). 갈래는 여덟이다: M43의 다섯(`gourmet/filter.ts`의 상수를 **그대로 펴서** 쓰므로 두 화면의 초밥이 다른 이모지를 달 수 없다) + 카페☕·식사🍚·술집🍶 (`gourmet/userGenres.ts`, 순수 데이터+토글 헬퍼). 픽커는 **맛집 칸의 카드 편집 시트에만** 서고(`card-genre-chip` 여덟, 같은 칩 재탭이 해제 — 「없음」 버튼을 따로 두지 않은 이유는 해제가 이미 같은 손가락 자리에 있기 때문), 맛집 칸이 아닌 카드를 편집할 때는 **원래 값을 그대로 되돌려 싣는다**(칸을 옮겼다고 이름표가 지워지지 않는다). 보드 카드는 제목 **앞**에 이모지 하나(`card-genre-mark`) — 칩 줄에 넣지 않은 이유는 M48이 📝를 칩으로 넣지 않은 이유와 같다(칩은 ＋N으로 접히는 자리라 바쁜 카드에서 표식이 사라진다).

**③지도 ⭐ 층** `components/map/UserGourmetLayer.tsx`(훅 + 토글 + 패널 + 팝업)가 **`MapView`의 오버레이**로 산다 — M43의 🍜가 `GoogleMapView` **안에** 살며 「구글 시트에만」을 사는 자리로 지킨 것과 정반대인데, 이유도 정반대다: 원천이 카드라 물어볼 곳이 없어 **두 엔진 모두**에서 뜬다. 엔진이 갈리는 것은 핀을 그리는 방법뿐이고(Leaflet `mapBase.userGourmetIcon` / 구글 `googlePin.createUserGourmetPinElement`), 무엇을 그릴지는 `gourmet/userSpots.ts`(순수)가 한 곳에서 정한다. **M27의 범위 필터를 통과하지 않는다** — 맛집 칸의 위치 있는 카드는 배치 여부와 무관하게 전부 선다(아직 어느 날에도 안 넣은 후보야말로 지도에서 봐야 하는 것이다). 핀은 M45의 AI 핀과 같은 32px·같은 자리의 이름표이되 링이 **초록**이고 이름표가 「내 맛집」(`usergourmet-pin-label`) — 색으로만 가르지 않는다. 필터는 장르 칩 8 + 「장르 없음」 포함 여부이고 선택은 `stores/userGourmetPref.ts`(기기별, M43과 같은 결). 위치 없는 카드는 패널의 「위치 없는 N곳」 한 줄로만 알린다(핀 불가). 팝업은 **두 엔진 같은 한 장**이다(Leaflet 네이티브 말풍선을 쓰면 같은 곳이 두 얼굴을 갖는다): 제목·장르·주소·메모 + 「보드에서 편집」·「길찾기」(M42 그대로). **390px 실측 결과 두 패널은 세로로 못 선다** — 위쪽 왼편에 버튼이 셋(전체화면·🍜·⭐)이 되면서 M43 패널이 `top-[9.5rem]`→`top-[12.25rem]`로 한 칸 내려갔고, ⭐ 패널은 그래서 **지도 아래쪽**(`inset-x-2 bottom-2`)에 산다 — 두 층을 동시에 켜도 패널이 겹치지 않는 유일한 배치다. 그 대가로 구글 갈래의 두 팝업 z가 `z-10`/`z-20` → `z-[1150]`/`z-[1160]`이 됐다(팝업은 언제나 패널(z-1050)을 이겨야 한다; 팝업은 화면 아래 두 칸에만 서므로 위쪽 둥근 버튼 z-1100을 가리지 않는다). ⭐ 버튼은 구글 시트에서 🍜 아래(`8.75rem`), 🍜이 없는 OSM 시트에서는 그 자리(`5.5rem`)에 선다 — 빈 칸을 남기면 「저기 뭔가 사라졌나」가 된다. 레이어를 **켠 상태는 기억하지 않는다**(M43은 돈이 나가서, 이쪽은 지도 탭의 기본 화면이 「이 여행의 일정」이어야 해서). 패치노트 v18).
→ **M50 6기 버그 헌터 수정 블록** (버그 20건 + 사용자 요청 1건 · M50-fix: v24의 상시 가로 스크롤바가 보드에서는 내용 맨 아래(화면 밖)에 붙어 보이지 않던 것을, 스크롤러와 scrollLeft를 양방향으로 묶은 `StickyHScrollbar` 대리 막대(sticky bottom, lg 전용, `board-hscrollbar`)로 교체 — index.css 스크롤바 블록이 `[data-scrollbar-proxy]`를 같은 목록에 든다. 패치노트 v20. M50-fix2: 안드로이드에서 하단 탭 바 소실·시트 확대·저장 버튼 실종이 재발 — 실체는 렌더링이 아니라 **입력칸 포커스 자동 확대가 풀리지 않고 고착**되는 것(확대되면 fixed 탭 바가 레이아웃 뷰포트 아래 = 화면 밖). index.html viewport에 maximum-scale=1, user-scalable=no 추가로 페이지 확대 자체를 잠금 — 지도 핀치는 라이브러리 자체 처리라 무관, iOS는 원래 user-scalable을 무시하므로 무변화. 패치노트 v21). 성격이 「새 기능」이 아니라 「이미 있던 것이 거짓말하던 자리」라, 대부분의 고침이 **규칙을 한 곳으로 모으는** 모양이다.

**①이동은 길이를 깎지 않는다** (헌터A #1·#2·#5 — 이 블록에서 가장 깊은 것). `utils/time.ts`에 `clampMove(start, duration)`가 **추가**됐다(`clampEntry`는 한 글자도 안 고쳤다 — 그것은 여전히 *생성·리사이즈*의 규칙이다). 갈라진 지점: `clampEntry`는 시작을 고정하고 자정을 넘는 만큼 **길이를 깎고**, `clampMove`는 길이를 지키고 **시작을 `[0, 1440−duration]`에 세운다**. 자정을 넘길 수 없다는 것은 모델의 제약(엔트리는 한 달력일에 매인다)이고, 그 제약은 시작이 멈추는 것으로 말해야지 일정이 썩는 것으로 말하면 안 된다. `workspaceStore.moveEntry`만 새 함수로 갈아탔고 `scheduleCard`·`newEntry`·`resizeEntry`는 그대로다. 미리보기가 거짓말하지 않도록 **두 스테퍼의 상한도 같은 값**으로 맞췄다(`EntryDetailSheet.stepStart`·`ScheduleSheet.stepStart`: `DAY_MIN − MIN_ENTRY_MIN` → `DAY_MIN − durationMin`) — 전에는 화면이 「23:45–02:45」를 보여 주고 스토어가 조용히 15분으로 잘라 넣었다. **기존 단위 스펙 1건을 뒤집었다**: `workspaceStore.test.ts`의 「shortens rather than overflows at the end of the day」(`{1395,45}`) → 「stops the start rather than shortening」(`{1320,120}`). 그 한 줄이 버그의 계약상 뿌리였다.

**②드래그 undo 완전 복원** (헌터A #2). `PlanDndContext`의 `from`에 `durationMin`이 실렸고, 되돌리기는 **먼저 옮기고 그 다음 늘린다** — 순서가 뒤집히면 늦은 시각에서 길이를 되찾으려다 `clampEntry`에 잘린다. `updateEntry`의 `EntryPatch`(note 전용)를 넓히지 않으려고 기존 두 액션만 조합했다.

**③폰 드래그 자동 스크롤** (헌터M1, 실측 636px → 37px). dnd-kit의 기본 문턱은 **컨테이너 높이의 비율**(0.2)이고 재는 대상이 손가락이 아니라 **끌고 있는 블록의 사각형**이다. 320×568에서 보이는 그리드는 170px, 한 시간 블록은 54px이라 블록 아래 모서리가 **가만히 있어도** 문턱 안이었다. `src/dnd/autoScroll.ts`(신규, 순수)의 `nearScrollEdge`가 **절대 24px · 손가락 기준**으로 다시 판정하고 `DndContext autoScroll={{acceleration:1.2, interval:10, canScroll}}`로 물린다. 가로·세로를 **또는**으로 묶어 보드 레일의 좌우 자동 스크롤은 살렸다.

**④Escape는 한 층만 닫는다** (헌터D2 #1). `ConfirmDialog`(+`PlaceFixDialog`)가 `MapModal`의 선례대로 **캡처 단계 + stopPropagation**으로 옮겼다. `Sheet`는 버블에서 듣고 있으므로 window 캡처가 먼저 삼킨다.

**⑤팝오버 탭이 밑의 카드를 열던 것** (헌터A #3). 고정된 `HoverNote` 팝오버는 자기를 낳은 카드 **위에** 겹치고 `pointer-events:auto`다. 바깥 닫기 리스너가 `pointerdown`에서 곧바로 닫아 버리면 뒤이어 오는 `click`이 갈 곳을 잃고 **밑의 카드로 재겨냥**된다. 이제 팝오버 자신의 `pointerdown`은 예외로 두고, 닫는 일은 팝오버의 `onClick`이 맡는다(그때는 클릭이 이미 배달된 뒤라 샐 곳이 없다).

**⑥일수 축소 = 무확인 소멸** (헌터A #4). `SheetWizard`가 저장 전에 **지워질 일자와 그 위의 배치를 센다**(✈️ 카드는 마법사 소유라 세지 않는다). 있으면 `ConfirmDialog`(「배치 N개가 있는 일자 M개가 삭제됩니다」)를 먼저 띄우고, 승낙하면 `undoDelete`와 같은 **스냅샷 되돌리기**(10초)를 함께 낸다.

**⑦메모 안읽음 파괴** (헌터M2 #3). 「동기화 설정」은 시트라 메모 탭 위에서도 열린다 — 거기서 프로필을 바꾸면 `MemoView`는 마운트된 채 `readKey`만 갈리고 읽음 이펙트가 **새 사람 이름으로 즉시** 「다 읽었음」을 찍었다. 이제 프로필이 방문 중에 갈리면 읽음을 **미루고**, 새 독자가 스레드를 실제로 만졌을 때(스크롤·누름) 푼다. 판정은 `visit`과 같은 이유로 **렌더 중**에 한다(이펙트로 미루면 갈린 그 렌더에서 읽음이 먼저 돈다).

**⑧두 지도 층의 자리 합의** (헌터M2 #1 = 헌터B #1, 헌터B #2). M49의 「위/아래로 나눠 놓았으니 안 겹친다」가 **폰 지도 상자가 낮으면 무너진다**(360×640에서 121px 겹침 실측). `components/map/mapLayerSlots.ts`(신규)가 모듈 슬롯 둘을 들고, 한쪽 패널이 펼쳐지면 다른 쪽은 알약으로 접힌다(층을 **켜는 것**도 펼치는 것으로 친다). 크게 펼쳐진 패널이 늘 하나뿐이므로 남은 자리가 계산 가능한 상수가 되고, `max-h`가 `55%`/`45%` → `calc(100% − …)`로 바뀌었다. 팝업도 같은 슬롯을 쓴다: 한쪽이 열리면 다른 쪽은 닫히고 **방금 연 쪽이 위**(`mapPopupZ`, 1160/1165 — ⭐의 고정 `z-[1200]`을 걷어냈다). 360·390·430 실측 겹침 0.

**⑨노치** (헌터B #5). 전체화면은 `fixed inset-0`이라 안전영역까지 먹는데 복귀 버튼만 그것을 알고 있었다. 지도 상자가 `--map-safe-top` CSS 변수를 한 번 심고(전체화면일 때만 `env(safe-area-inset-top)`, 아니면 `0px`), 🍜·⭐ 토글·「내 위치」·패널 top·오류 줄이 `calc(var(--map-safe-top,0px) + …)`로 읽는다. 프롭을 네 군데로 꿰지 않는 이유는 두 층이 서로 다른 파일에 있고 `fullscreen`을 모르기 때문이다.

**⑩나머지** — 제출 잠금 `components/common/useSubmitLock.ts`(신규 훅, ref여야 한다: 상태로 두면 두 번째 클릭이 리렌더 전에 옛 값을 읽는다)를 `CardEditSheet`·`ScheduleSheet`·`TripFormDialog`·`SheetWizard` 넷에 (헌터D2 #2·#3). 짧은 블록의 리사이즈 손잡이가 12px 고정이라 15분 블록(13.5px)의 **89%**를 덮던 것 → 높이의 1/3 이하로 줄이고 24px 미만 블록에는 아예 세우지 않는다(헌터A #6). 상세 시트 저장으로 창(일자)이 바뀌면 폰 페이저가 따라가고 「1일차로 이동했어요」(헌터A #8). 롱프레스로 메뉴가 열렸으면 뒤따르는 click 하나를 삼켜 라이트박스가 같이 열리지 않게(헌터M2 #2). 메모 초안(text+staged)을 `stores/memoDraft.ts`(신규, **메모리·비영속** — 보내지 않은 말은 동기화되어서도, 며칠 뒤에 되살아나서도 안 된다)로 승격(헌터B #4). 기준 통화를 현지 통화와 같게 바꾸면 짝을 즉시 정리(헌터B #3). 「직접 입력」 토글이 프리셋을 해제해 입력칸이 바로 뜨게(헌터A #7). `LocationAuditSheet` 본문도 구글 키 유무로 분기(헌터B #6). `googleFailed`를 **시트 전환에도** 리셋해 영구 폴백을 풀었다(헌터B 의심1).

**⑪사용자 요청 — 데스크톱 가로 스크롤바.** `pointer: fine`에서 `board-scroller`·`timeline-scroller`에 늘 보이는 스타일드 막대. **두 엔진에 따로 말해야 한다**: 크롬 121+는 `scrollbar-width`가 켜져 있으면 `::-webkit-scrollbar`를 통째로 무시하므로, `@supports selector(::-webkit-scrollbar)` 안에서 표준 속성을 `auto`로 되돌리고 가상요소로 그린다(가상요소를 그리는 것 자체가 겹침 막대를 자리 차지하는 고전 막대로 바꾼다). 파이어폭스는 `scrollbar-width: thin` + `scrollbar-color` 두 줄을 그대로 받는다. 폰은 지금까지대로 숨김. **컨테이너의 헤드리스 크로미움은 스크롤바를 아예 렌더하지 않아 실측 검증이 불가능했다** — 번들에 규칙이 실린 것과 `scrollbar-width`가 `auto`로 계산되는 것(=@supports 갈래가 맞았다는 뜻)까지만 확인했다. 실기 확인 필요.

패치노트 v19).

### M51 — 「하단 메뉴가 사라진다」의 진짜 원인 (2026-09-03)

M45-fix(backdrop-filter)·M50-fix2(확대 잠금)가 각각 다른 원인을 짚고 재발했던 그 증상의
**확정 판정**이다. Fable·Opus 두 토론자가 독립 분석에서 같은 결론에 도달했고, 헤드리스
크로미움 `isMobile` 컨텍스트에서 재현·계측했다.

**연쇄** (실측, Pixel 5 컨텍스트 384×747):

1. AI 도우미를 켠 폰에서 **일정 헤더 액션 줄이 356px**가 되어 뷰포트를 39px 넘긴다
   (`documentElement.scrollWidth` 423 > `innerWidth` 384).
2. Blink가 「내용 폭 맞춤」 최소 배율을 잡고 **레이아웃 뷰포트를 423×823으로 늘린다**.
3. `h-dvh`인 셸(`main`)은 가시 영역(384×747)에 남는데 `fixed`인 탭 바·시트는 늘어난
   레이아웃 뷰포트를 쓴다 → 탭 바가 화면 63px **아래**에, 시트가 오른쪽으로 39px 잘려
   그려지고 시트 푸터의 「저장」이 화면 밖으로 나간다.

**1차 원인은 ①의 오버플로다.** 순수한 배율 기억(삼성 인터넷의 사이트별 확대)만으로는 같은
프레임에서 `main` 폭 < 탭 바 폭이 될 수 없다 — 삼성 인터넷의 강제 줌·구 meta는 「최소 배율
< 1을 허용」하는 **조건**일 뿐이다. 그래서 ①②를 없애는 것이 근본이고 ③을 견디는 것은 방어층이다.

**세 층으로 고쳤다.**

1. **폭 예산(근본).** `TimelineView`에 상수 옆 실측 표를 두고 AI 두 개가 좁은 줄에서
   물러난다: `AI_REVIEW_NEEDS_PX = {icons:336, labels:768}`, `AI_ASK_NEEDS_PX =
   {icons:424, labels:768}`, 그리고 `EDIT_NEEDS_PX`가 M32의 `REPORT_NEEDS_PX`처럼
   두 단계가 됐다(`{plain:344, crowded:384}`). 두 대역인 이유는 `sm`(640px) 위에서 버튼마다
   이름이 붙어 필요 폭이 두 배가 되기 때문 — 하나의 기준선으로 뭉뚱그리면 640~767px에서
   그대로 넘친다(실측 +128px). **AI 묻기(✨)가 먼저 물러나는 이유는 보드 탭 헤더에 같은
   버튼이 하나 더 있어서**다. 보드 헤더는 320px에서 7px 넘쳤는데, 여기서는 버튼을 빼는 대신
   액션 묶음을 `flex-wrap`으로 바꿨다(✨ 두 개가 나란히 서면 어느 쪽이 무엇인지 안 읽힌다).
   실측: 320~1100px 전 구간, AI 켬/끔 양쪽에서 `scrollWidth == innerWidth`.
2. **그물.** `AppShell`의 `main`에 `overflow-x: clip`. `hidden`/`auto`가 **아닌** 이유는
   그 둘이 스크롤 컨테이너를 만들어 페이지 스크롤·sticky 날짜 머리·dnd 자동 스크롤을 상자
   안에 가두기 때문. html/body가 아닌 이유는 루트의 `clip`이 `hidden`으로 해석돼 문서 폭이
   줄지 않기 때문. 실측: 헤더에 88px를 강제로 밀어 넣어도 `innerWidth`가 384로 고정된다.
3. **fixed 요소의 `dvw`/`dvh` 앵커.** `index.css`의 `.tb-vp-fill`(전면 오버레이)·
   `.tb-vp-bottom`(하단 바, `--tb-vp-bottom-offset`로 탭 바 높이만큼 더 올림)·
   `.tb-vp-cap`(포털 팝오버 폭 상한). `lg` 미만에서만, `@supports (width:100dvw)` 안에서만
   켠다(데스크톱 고전 스크롤바에서 `100dvw`는 가로 스크롤을 **만들어 낸다**; 미지원
   브라우저에서는 규칙이 통째로 사라지고 기존 `inset` 선언이 그대로 산다). `dvh`는 소프트
   키보드에 반응하지 않으므로 입력 포커스 때 셸이 쪼그라드는 새 버그가 없다 — JS
   `visualViewport` 방식을 일부러 쓰지 않은 이유다. 층 3만 단독 검증: `clip`을 끄고 레이아웃
   뷰포트를 455×886으로 늘린 상태에서도 탭 바 690~747·시트 0~384×0~747·저장 691~735.

**viewport 메타 롤백.** M50-fix2가 넣은 `maximum-scale=1.0, user-scalable=no`를 **걷어냈다**.
원인이 확대가 아니라 폭이었으므로 잠글 이유가 없고, 확대 금지는 저시력 사용자에게서 확대를
빼앗는 접근성 손실이다. 지금은 `width=device-width, initial-scale=1.0, viewport-fit=cover`.

**개발 빌드 카나리아.** `AppShell`이 `import.meta.env.DEV`에서만 `innerWidth >
visualViewport.width`를 2초마다 보고 `console.warn` 한 줄을 남긴다 — body 포털에서 무언가
넘치면(그것은 `main`의 clip 밖이다) 다음 개발자가 즉시 안다.

**회귀 스펙 `e2e/viewportfit.spec.ts` (신규 6건).** 기존 253건이 이 결함을 못 잡은 이유는
전부 **데스크톱 컨텍스트**(`isMobile: false`)였기 때문이다 — 그 컨텍스트의 Chromium은
`<meta name="viewport">`를 읽지 않고 모바일 스케일링도 하지 않으므로, 뷰포트를 384px로
줄여도 그것은 「작은 데스크톱 창」이지 폰이 아니다. 새 스펙은 `devices['Pixel 5']`
(`isMobile: true`)로 384×747·360×640에서 ①다섯 탭 ②엔트리 시트 ③AI 켬/끔 양쪽의 헤더
(접기 chevron의 오른쪽 끝 ≤ `innerWidth`) ④**헤더를 강제로 넘치게 만들어도** 탭 바가 화면
안에 남는지를 못박는다. 단언 세 줄은 `innerWidth === visualViewport.width`,
`documentElement.scrollWidth <= innerWidth`, 탭 바·시트 푸터의 bottom ≤ `visualViewport.height`.

패치노트 v22.

### M52a — 드로우 보드 코어 (2026-09-04)

여섯 번째 탭 「드로우」. **관광지 사진 위에 낙서로 브레인스토밍하는 자리**이고, 이번
회차는 그 코어(모델·병합·편집기)까지다. 배경 사진과 카드 연결은 M52b.

**모델 (additive, schemaVersion 그대로 1).** `Workspace.drawPages?: Record<Id, DrawPage>`
+ `Trip.drawPageOrder?: Id[]`. `DrawPage`는 **요소를 자기 안에 담는다**
(`elements: Record<Id, DrawElement>` + `elementOrder: Id[]`) — 요소는 개수가 천 단위로
자라는 유일한 것이고, 페이지를 지우면 그 전부가 함께 사라져야 하는데 최상위 맵에 있으면
그 「전부」를 톰스톤으로 일일이 말해야 한다. `DrawElement`는 `type`으로 갈리는 판별
유니온 일곱(`stroke`·`rect`·`ellipse`·`line`·`arrow`·`text`·`sticker`)이고, 좌표는 전부
**페이지 로컬 CSS px 정수**다. 획의 점은 `{x,y}[]`가 아니라 **평탄 배열**
(`[x0,y0,x1,y1,…]`) — 같은 200점이 객체 배열로는 3KB, 이 모양으로는 1KB 아래다.

**삭제는 톰스톤이 아니라 `deletedAt` 도장이다** (페이지·요소 모두). 이유는 M21의
`MemoMessage.removedAt`과 **글자 그대로 같다**: `Tombstone['entity']`는 모든 빌드가
`MAP_OF` 표에서 찾는 닫힌 집합이라, M52a를 모르는 기기에 `'drawElement'` 톰스톤이 닿으면
그 표를 `undefined`로 색인하고 다음 줄에서 죽는다. 도장은 평범한 편집이므로 LWW가 삭제를
그대로 실어 나르고, 30일(`TOMBSTONE_TTL_MS`)이 지나면 병합이 도장째 걷어 간다 — 톰스톤
GC와 같은 시계다. 백업 내보내기/가져오기·세션 분리는 워크스페이스를 통째로 다루므로 한
줄도 고치지 않았다.

**병합은 두 겹이다** (`sync/merge.mergeDrawPage`). 페이지의 **껍데기**(제목·배경·
`elementOrder`)는 평범한 엔티티 LWW로 갈리고, `elements`는 **요소 하나하나가 따로**
갈린다. 페이지를 통째로 LWW하면 두 사람이 같은 페이지에 동시에 그렸을 때 늦게 저장한 쪽이
상대의 획을 통째로 지우는데, 그건 병합이 아니라 덮어쓰기다. `elementOrder`에는 **지운
요소도 남는다** — 실행취소로 되살린 획이 맨 위가 아니라 원래 층으로 돌아와야 하고, TTL이
요소를 걷어 갈 때 그 줄도 함께 사라진다. `reconcileOrder`는 비교자를 받는
`reconcileList`로 한 겹 벗겨져 재사용됐다(요소에는 `createdAt`이 없어 `updatedAt`으로
정렬한다 — 획 하나마다 필드를 하나 더 얹으면 그것이 곧 파일 크기다). 여행이 사라지면
스케치북도 톰스톤 없이 사라진다(메모와 같은 규칙). `drawPages`·`drawPageOrder` 둘 다
**없으면 만들지 않는다**: 빈 `{}`/`[]`를 붙이면 M52a 이전 워크스페이스가 자기 자신과
달라져 모든 기기가 한 번씩 의미 없는 푸시를 한다(`mergeSeenBy`와 같은 조심).

**저장은 pointerup에서 한 번.** 그리는 동안에는 스토어를 건드리지 않는다 — 매 프레임
저장하면 워크스페이스가 초당 수십 번 직렬화되고, 폴링으로 들어온 상대의 획이 내 손 밑에서
리렌더를 일으킨다. 손을 떼면 `draw/simplify.finishStroke`가 **정수 양자화 → RDP 단순화 →
다시 접기**를 지나 요소 하나를 만든다(`DRAW_SIMPLIFY_TOLERANCE = 1.2`px, 실측으로 점 수가
1/4~1/6). 콕 찍은 점은 두 점으로 늘린다 — 폴리라인은 점 하나로 아무것도 그리지 않지만,
둥근 캡을 가진 길이 0의 선은 정확히 「점」으로 보인다.

**용량 가드는 막지 않는다.** `src/draw/limits.ts`의 `DRAW_WARN_BYTES = 8_000_000`(M52b-fix에서 1.5MB→8MB — 서버 `MAX_BODY_BYTES` 10MB의 80%. 100MB급을 원하면 상수가 아니라 저장 위치를 바꿔야 한다: 드로우는 워크스페이스 JSON 안이라 획마다 통째로 PUT된다)
(**바꾸려면 이 숫자 하나만**). 드로우 몫의 직렬화 크기가 그것을 넘으면 드로우 탭 맨 위에
중립 톤 한 줄(`draw-size-warning`)이 뜬다 — 여기서 넘친 것은 「데이터가 사라진다」가 아니라
「동기화가 무거워진다」이고, 브레인스토밍 도구가 「더 못 그립니다」라고 말하는 순간 그것은
브레인스토밍 도구가 아니다.

**도구 열하나** — 펜·형광펜·지우개·선택·직선·화살표·사각형·타원·글자·스티커(24종·2단)·손,
색 6·굵기 3·실행취소/다시실행. 실행취소는 **한 가지 모양의 걸음 하나**로 전부를 표현한다:
`{id, before, after}` — `before`가 없으면 추가, `after`가 없으면 삭제, 둘 다 있으면 이동.
그래서 되돌리기는 `putDrawElement`(있는 그대로 복원, `deletedAt`을 벗긴다) 아니면
`deleteDrawElement` 둘 중 하나이고, 스택은 **편집 세션의 것**이라 페이지를 바꾸면 비워진다.
맞힘 판정은 SVG의 히트 테스트가 아니라 `draw/geometry.hitTest`(순수)다 — 굵기 2px짜리 선을
손가락으로 정확히 짚으라는 것은 폰에서 불가능한 요구이고, 「가까이 지나가면 맞은 것」은
브라우저가 답해 주지 않는다. 화살촉도 `marker`가 아니라 `arrowHead`가 계산하는 두 점이라
방향이 순수 함수의 답이 된다.

**입력.** Pointer Events 하나로 셋을 가른다: 손가락 하나 = 도구, **손가락 둘 = 언제나
팬/줌**(두 번째 손가락이 닿는 순간 그리던 것은 없던 일이 된다 — 확대하려던 손이 줄을 하나
긋고 끝나면 그건 확대가 아니다), 손 도구/Space = 드래그 팬. 확대는 `viewBox`가 좁아지는
것이지 페이지가 커지는 것이 **아니다**(M50-fix2가 「페이지 확대 고착」으로 데인 자리라,
`touch-action: none`은 캔버스에만 건다). 휠은 `ctrl/meta`면 줌, `deltaX`가 있거나
`shift`면 팬(트랙패드 두 손가락 밀기), 그 밖(휠만 있는 마우스)은 줌이다. 페이지는 고정
4000×4000이고 열면 한가운데에서 시작한다.

**탭 여섯 칸.** `grid-cols-5` → `grid-cols-6`. 320px에서 한 칸이 53px인데 「드로우」만
세 글자라, **그 칸에만** 한 단계 작은 활자를 준다(`NARROW_TAB_LABEL`, `lg`에서는 원래
활자) — 탭 줄을 가로 스크롤로 만드는 것보다 조용하고, 여섯을 다 줄이면 앞의 다섯이 이유
없이 작아진다. 320/360/384 실측으로 `scrollWidth <= innerWidth`와 여섯 칸 전부의 오른쪽
끝을 `draw.spec`이 지킨다. 해시에 두 번째 칸이 생겼다: `#/draw/<pageId>`
(`HashSync.parseDrawPageId`/`hashFor`) — 없는 페이지를 가리키면 조용히 목록으로 되돌아가고
주소도 같이 고쳐진다. 드로우가 아닌 탭으로 갈 때 페이지를 **닫지 않는다**(지도에 다녀와도
그리던 페이지로 돌아온다).

**기존 스펙 변경 (전부 「탭 5개」 단정).** `smoke`(제목·개수·라벨 목록·id 목록),
`unread:187`, `profile:75`, `pwa:125`는 6으로, `viewportfit`의 「다섯 탭」 순회에 `draw`
추가. 그 밖의 스펙은 한 글자도 고치지 않았다.

패치노트 v23.

### M52a-fix + M52b — 동시 편집의 이름·딥링크, 그리고 배경·카드 연결·PNG (2026-09-05)

6기 검증(스크래치패드 `draw{O1,O2,S1,S2,H1,H2}`)이 확정한 결함 다섯을 고치고, M52a가
일부러 남겨 둔 셋(배경 사진·카드 연결·PNG)을 붙였다. **모델은 여전히 additive**다:
`Card.drawPageId?`가 하나 늘었을 뿐이고 `DrawPage.background`는 M52a에서 이미 있었다.

**①「페이지 이름이 상대의 획에 덮인다」 (drawO2 C5).** 원인은 스토어였다:
`putPage`가 **요소 하나를 그릴 때도** 페이지 껍데기의 `updatedAt`을 찍었고, 병합의
껍데기 LWW가 그 도장으로 제목·배경·`elementOrder`를 통째로 골랐다. 그래서 이름을 바꾼
쪽이 상대의 획 하나에 졌다. 이제 스토어의 손이 둘로 갈린다 — `putPageShell`(제목·배경·
삭제 도장, 시각을 찍는다)과 `putPageBody`(요소 추가·수정·삭제, **찍지 않는다**). 세 가지가
따라온다: (a) 목록의 「수정 시각」은 저장된 값이 아니라 `draw/pages.pageTouchedAt`이
껍데기와 요소의 최댓값으로 **계산**한다. (b) `elementOrder`는 껍데기 LWW의 배열 하나가
아니라 두 배열을 겹친 뒤(`mergeSequences`) 살아남은 요소로 재조정한다 — 그러지 않으면
동시에 그린 두 획 중 하나가 배열에서 빠져 맨 뒤 층으로 다시 붙는다. (c) **지운 뒤에
상대가 그렸으면 페이지가 살아난다**를 병합이 명시적으로 판정한다(요소 하나가 `deletedAt`
보다 늦으면 되살린다). 요소가 껍데기 시각을 밀지 않게 된 순간 그 판정이 껍데기 LWW에서
사라지기 때문이고, 톰스톤이 나중에 편집된 엔티티를 이기지 못하는 규칙과 같은 답이다.

**②「다른 탭에서 딥링크를 밟으면 id가 사라진다」 (drawO2 D4/D6).** `HashSync.applyHash`가
`setTab('draw')`를 **먼저** 부르고 그 뒤에 두 번째 칸을 읽었다 — 그 사이에 구독자가 깨어나
「드로우인데 페이지가 없다」를 보고 주소를 `#/draw`로 고쳐 썼고, 다음 줄이 읽은 것은 그
고쳐진 주소였다. 이제 **해시를 먼저 다 읽고 한 번의 `setState`로** 탭과 페이지를 함께
반영한다. 앱 안에서 페이지를 여는 길도 같은 한 줄이 됐다: `uiStore.openDrawPage(id)` —
카드의 🎨 칩이 그 위에 선다.

**③ 페이지 순서가 상대의 페이지 추가에 덮인다 (C8).** `Trip`은 통째로 LWW되는 엔티티라,
페이지를 하나 붙이며 `trip.updatedAt`을 찍으면 그 도장이 **상대가 손으로 만든 순서**를
이긴다. `addDrawPage`·`duplicateDrawPage`는 이제 `drawPageOrder`만 늘리고 도장은 찍지
않는다(붙인 페이지는 병합의 `reconcileOrder`가 어차피 되찾아 준다). 도장을 찍는 것은
**사람이 순서를 바꾼** `moveDrawPage`뿐이다.

**④ 한글 글자의 맞힘 상자가 62%였다 (drawO1 F-1).** `elementBounds`가 글자 수 × 0.62em을
썼는데 한글은 한 칸을 다 먹는다 — 「오사카 어디 갈까」의 오른쪽 절반이 지우개도 선택도
닿지 않는 죽은 자리였다. 이제 **문자마다** 어림한다(CJK·전각·이모지 1.0em, 그 밖 0.62em,
`[...text]`로 코드포인트가 아니라 문자 단위로). 실측: 선택 테두리 494px vs 실제 글자
480px(예전 298px). 줄바꿈도 같은 함수가 다룬다(가장 긴 줄이 폭, 줄 수가 높이).

**⑤ 오른쪽 버튼으로 그려졌다.** `onPointerDown`에 `event.button !== 0` 가드. `isPrimary`는
**마우스에만** 묻는다 — 두 번째 손가락은 `isPrimary`가 false이고, 그것까지 막으면 핀치
줌이 사라진다.

**⑥ 데스크톱 편의.** 도구 버튼에 `title`(+단축키 숫자), 그리고 단축키: Ctrl/Cmd+Z·
Ctrl/Cmd+Shift+Z·Ctrl+Y·Delete/Backspace·Esc·숫자 1~9. **입력칸에 포커스가 있으면 전부
물러선다**(시트가 열리면 그 입력칸이 포커스를 가져가므로 규칙 하나로 덮인다).

**⑦ 탭을 다녀와도 그대로.** `stores/drawSession.ts`(신규, **비영속 모듈 메모리** —
`stores/memoDraft`와 같은 이유)가 페이지별 뷰(중심·배율)·도구 서랍·실행취소 스택을 든다.
탭을 옮기면 `DrawEditor`는 언마운트되지만 서랍은 남는다. **새로고침은 초기화다 — 의도된
것이다**: 그건 데이터가 아니라 손의 자리이고, 며칠 뒤에 되살아나면 오히려 놀랍다.
뷰 상태에 `pageId`를 달아 두는 이유는 페이지를 바꾼 첫 렌더에서 옛 뷰가 새 페이지의
서랍에 잘못 저장되지 않게 하기 위해서다.

**⑧ 터치 타깃.** `formStyles.TOUCH_ICON_BUTTON_CLASS`(신규 — 모바일 44px / lg 36px,
앱 표준 `BTN_SIZE`와 같은 두 단)를 드로우 도구 바·페이지 카드의 아이콘 버튼에. 실측:
320/360/390px에서 도구 버튼·카드 버튼 전부 44×44, 문서 가로 넘침 0, 도구 바는 탭 바 위.
도구 바가 두 줄 44px가 되면서 폰의 자리비움도 6.5rem → 7.5rem.

**⑨ 엣지 8종.** 페이지 이름은 저장 직전에 잘린다(`clampPageTitle`, `DRAW_TITLE_MAX = 60`;
빈 이름·공백은 원래 이름을 지킨다). 글자 요소는 500자 상한(`DRAW_TEXT_MAX`)이고 줄바꿈은
`tspan` 여럿으로 그려진다(입력칸이 `textarea`가 됐다 — Enter는 넣기, Shift+Enter가 줄바꿈).
실측: 스티커 100개 연타 3.3s·요소 100개, 페이지 50장 목록 가로 넘침 0, 지운 페이지 딥링크는
목록으로, 빈 페이지 복제 정상, 콘솔 오류 0.

**⑩ 배경 사진 (M52b).** ⋯ 메뉴 → 「배경 사진」. 바이트는 카드 사진과 **완전히 같은 길**로
들어간다(`preparePhoto` → `photoBlobs` → `photoSync`), 페이지는 `{photoId, opacity}` 하나만
든다. 그래서 **`utils/photos.referencedPhotoIds`에 드로우 배경을 더하는 세 줄이 이 기능의
목숨줄이다** — 그것이 없으면 `photoGc`가 30초 뒤에 배경을 지운다(e2e가 GC를 두 번 돌려
지켜본다). 사진 포함 백업(`exportImport.referencedIds`)에도 같은 세 줄. 화면에서는 `<image>`
하나가 요소보다 **먼저** 그려지고, 자리는 `preserveAspectRatio="xMidYMid meet"`가 정한다
(페이지 4000×4000 안에 원본 비율로, 가운데). 투명도는 0.2~1(`clampOpacity`) — 0을 허용하지
않는 이유는 완전히 사라진 배경을 되돌릴 손잡이가 화면에 없기 때문이다. 복제한 페이지는
같은 `photoId`를 **공유한다**(블롭이 불변이라 안전하고, 그래서 배경을 뗄 때 바이트를 직접
지우지 않고 GC에 맡긴다).

**⑪ 카드 🎨 연결 (M52b).** `Card.drawPageId?: Id` additive. 방향이 카드 → 페이지인 이유는
카드가 하나를 가리키고 페이지는 여럿에게 가리켜지기 때문이다(반대로 두면 같은 사실이 두
곳에 적힌다). 카드 편집 시트의 「드로우 페이지」 줄에서 고르거나 **「새 페이지 만들어 연결」**
(카드 제목으로 페이지가 그 자리에서 만들어진다 — 사진 한 장이 그런 것과 같은 이유로 저장을
기다리지 않는다). 카드에는 🎨 칩이 **칩 배열 맨 끝**에 서고(📷와 같은 이유로 먼저 접힌다)
탭하면 `openDrawPage`로 건너간다. 페이지 헤더의 「🎨 N」 팝오버는 그 필드를 거꾸로 훑어
만든다. **페이지를 지우면 칩만 조용히 사라지고 카드의 필드는 남는다**(택1·문서화): 삭제
실행취소가 페이지를 되살리면 연결도 함께 돌아와야 하고, 「지웠으니 카드도 고치자」는 병합이
갈린 기기에서 그 카드를 통째로 덮는 편집이 된다. 링크 칸에 앱 자신의 `#/draw/<id>`를 넣으면
`normalizeUrl`이 그대로 두고(예전에는 `https://#/…`가 됐다) 칩이 아니라 그 링크가 앱 안에서
열린다(`isInAppHash`).

**⑫ PNG 내보내기 (M52b).** ⋯ → 「PNG로 저장」. 요소를 다시 그리는 **두 번째 렌더러를 만들지
않는다** — 라이브 `<svg>`를 복제해 `viewBox`만 갈아 끼운다(캔버스는 화면 밖 요소까지 DOM에
들고 있다). 복제본이 손보는 것은 셋: CSS 변수로 칠한 종이를 날 값으로, blob: URL인 배경을
data URI로(둘 다 떨어져 나온 SVG 안에서는 풀리지 않는다), 선택 테두리는 걷어 낸다. 잘라 낼
영역은 `exportBounds`(요소+배경+여백 40, 빈 페이지는 1200×900)이고 배율은 2x. 폰에서는
`navigator.canShare({files})`면 공유 시트, 아니면 내려받기. **컨테이너의 헤드리스 크로미움은
`<a download>`의 비ASCII 파일 이름을 버린다**(실기 크롬·사파리는 한글 이름을 그대로 쓴다) —
그래서 e2e는 이름 규칙만 영문 제목으로 확인하고, 한글 이름은 `draw/png.test.ts`가 지킨다.

**신규 파일** `src/stores/drawSession.ts`·`src/draw/png.ts`·`e2e/draw2.spec.ts`(+각 테스트).
**기존 스펙은 한 건도 고치지 않았다** — 이번 회차의 e2e는 전부 additive다.

패치노트 v24.

### M53-1 — 드로우 편집기 재설계: 선택·리사이즈·다중 선택·겹침·복붙 (2026-09-05)

M53 대개편의 **블록 1**(손과 선택). 모델 변경 **0** — 리사이즈도 다중 선택도 복붙도 전부
기존 필드로 표현된다. 블록 2(이미지 요소·컬러 보드)가 딛고 설 바닥을 먼저 깔았다.

**① 제스처 상태 머신 하나.** M52a는 `draft`(state) + `dragging` + `panFrom` + `gesture`(ref
셋)를 따로 들었다. 거기에 리사이즈와 마퀴가 붙으면 조합이 폭발한다(팬 도중에 리사이즈가
시작되는 따위). 이제 판별 유니온 하나다: `draw|pan|pinch|move|resize|marquee`. 우선순위는
`onPointerDown` **한 곳**에서만 정해지고, 그 맨 위는 여전히 **두 손가락은 언제나 팬/줌**이다
(두 번째 손가락이 닿는 순간 하던 손짓은 없던 일이 된다 — 그리기든 리사이즈든).

**② 실행취소 걸음이 묶음이 됐다.** `DrawStep = { ops: DrawOp[]; order?: {before, after} }`.
`DrawOp` 자신은 한 글자도 안 바뀌었다. 셋을 골라 옮기거나 넷을 붙여넣고 **Ctrl+Z 한 번**이면
돌아간다. `order`가 따로 있는 이유는 겹침 순서가 요소의 필드가 아니라 페이지의 배열이기
때문이다(요소 변화와 순서 변화는 한 걸음 안에 함께 들 수 있고, 서로를 흉내 낼 수는 없다).

**③ 「모르는 요소는 안 보이고 안 맞는다」 default 넷.** `DrawElementView`의 switch,
`elementBounds`(0 상자), `hitTest`(false), `moveElementPatch`(빈 패치), 그리고 새
`resizeElementPatch`(빈 패치). **이 커밋이 블록 2의 전제다**: `image` 요소가 든 워크스페이스가
이 배포를 안 받은 빌드에 닿는 자리를 미리 메운다. 규칙으로 못박는다 — **요소 타입 추가에서
옛 빌드의 최선의 결말은 「그 요소만 안 보이는 것」이다**(M52a가 톰스톤 닫힌 집합에서 피했던
그 함정의 요소판). 그래서 블록 2는 **배포 2단계**다.

> **M53-fix에서 실측으로 완화.** 처음 이 자리에 적었던 「exhaustive switch가 `undefined`를
> 돌려주고 **렌더가 죽는다**」는 과장이었다. 테스터 3기가 M52b 프로덕션 빌드로 `image` 요소가
> 든 페이지를 실제로 열어 봤다: **크래시가 없다**(`pageerror` 0 · 편집기 정상 · 요소 수 0 —
> 리액트가 컴포넌트의 `undefined`를 「아무것도 그리지 않음」으로 받는다). 위험한 것은 렌더가
> 아니라 **요소를 만지는 순간**이다 — `elementBounds`의 `undefined`에서 `.x`를 읽는 자리
> (선택 상자·PNG 경계)와 `hitTest`가 boolean이 아닌 것을 돌려주는 자리. default 넷은 그래서
> 여전히 필요하고, 규칙도 그대로다. 바뀐 것은 **최악의 모양**뿐이다.

**④ 화면 표식 제거의 일반화.** `png.ts`가 걷어 내던 `[data-testid="draw-selection"]` 하나가
`[data-draw-chrome]` **속성 규칙**이 됐다. 선택 테두리·리사이즈 핸들·마퀴가 스스로 그 속성을
달고, 다음에 무엇이 늘어도 파일에서 자동으로 빠진다.

**⑤ 선택/리사이즈 (`src/draw/transform.ts`, 신규·순수).** `resizeElementPatch(el, from, to)`가
전부다: 획은 점 배열을 아핀 스케일하되 **`width`는 스케일하지 않는다**(굵기는 그림이 아니라
`hitTest`의 자이자 형광펜 배수의 근거다 — 왕복하면 정수 반올림으로 원래 굵기가 안 돌아온다),
도형·선은 좌표를 매핑, 글자·스티커는 `size`만 균등 스케일. 핸들은 요소의 `<g>` 안이 아니라
**캔버스 오버레이**에 그린다(`DrawElementView`는 아무 이벤트도 듣지 않는다는 규칙을 지키려고),
맞힘도 SVG가 아니라 순수 함수 `pickHandle`이다 — 크기 10/scale, 여유 24/scale(`eraserPad`와
같은 배율 나누기). **여유는 상자의 짧은 변의 3분의 1을 넘지 않는다**: 그 단서가 없으면 48px짜리
스티커는 네 모서리의 여유가 한가운데에서 만나 「옮길 수 없는 물건」이 된다. 부호 뒤집힘은
`normalizeBox`가 흡수하고 최소 크기는 8px(원래 두께가 0인 축은 0으로 남긴다 — 가로선의 높이에
8을 강제하면 선이 이유 없이 내려앉는다). 저장은 여전히 `endPointer` **한 번**이다.

**⑥ 다중 선택 (#1).** `selectedIds: Set`. **`select` 도구에서 빈 곳을 끌면 마퀴**이고 다른
도구는 예전 그대로다(전 도구에 적용하면 손 도구의 팬이 죽는다 — M51의 교훈대로 데스크톱에서는
재현되지 않는 종류의 회귀다). 마퀴는 「완전히 품은 것」이 아니라 **스치기만 해도** 잡는다(폰에서
획 하나를 통째로 감싸려면 페이지를 축소해야 한다). Shift+클릭은 토글이고 이동을 시작하지
않는다. 이미 고른 것을 짚으면 묶음 전체가 따라오고, 묶음 리사이즈는 묶음 bbox를 `from`/`to`로
준 같은 함수 하나가 답한다. 글자·스티커가 하나라도 섞이면 핸들이 **모서리 넷(균등)**으로 준다.

**⑦ 겹침 순서 (#6).** 선택 팝오버의 「맨앞·앞으로·뒤로·맨뒤」. 순수 함수는
`draw/pages.reorderIds`(고른 것끼리는 서로를 밀지 않고, **보이지 않는 이웃은 자리를 세지
않는다** — 지운 요소와 자리를 바꾸면 눈에는 아무 일도 안 일어난다), 스토어는
`setDrawElementOrder`(신규)가 `putPageBody`로 쓴다 — **껍데기 도장은 찍지 않는다**(M52a-fix ①).
**동시 편집에서는 늦게 저장한 쪽이 이긴다**: `mergeSequences`는 두 배열의 상대 순서를 이어
붙일 뿐이라 재배열을 확정적으로 보존하지 않는다. 요소를 잃지는 않는다(모르는 id는 버리고 빠진
id는 뒤에 붙인다).

**⑧ 키보드·접근성 (#8).** 화살표 1px / Shift+화살표 10px, Ctrl/Cmd+C·V·D, Delete는 이제
**고른 것 전부**를 한 걸음으로 지운다. 선택 상태는 `aria-live` 한 줄(`draw-selection-status`)이
읽어 준다 — 점선 테두리는 읽어 주지 않는다.

**⑨ 클립보드 (B1).** `drawSession`의 **모듈 메모리**(OS 클립보드가 아니다: 우리 JSON을 거기
넣으면 다른 앱에 붙는 쓰레기가 되고, `navigator.clipboard.read()`는 모바일 웹뷰에서 자주 없다).
**페이지 밖에 살아서 「페이지 간 복사」가 공짜로 따라온다.** 붙여넣기는 새 id·`+16` 계단
오프셋(연타하면 한 칸씩 더 내려간다)·**한 걸음**이고, 붙인 것이 곧바로 선택되어 손에 잡힌다.
폰에는 Ctrl이 없으므로 팝오버의 「복제」 버튼이 같은 일을 한다 — **그 한 줄이 모바일 동등성이다**.

**⑩ 곁다리 둘.** 선택한 글자를 **더블탭하면 그 자리에서 고친다**(같은 시트를 값과 함께 다시
연다 — 글자를 다 지우고 넣으면 그건 「지운다」는 뜻이다). 그리고 색·굵기는 규칙 하나다:
**고른 게 없으면 다음에 그릴 것, 있으면 그것**. 얹을 데가 없는 조합(스티커의 색, 글자의 굵기)은
조용히 건너뛰고, 형광펜의 굵기는 저장된 배수(`HIGHLIGHT_WIDTH_FACTOR`)를 지킨다.

**신규 파일** `src/draw/transform.ts`(+테스트)·`e2e/draw3.spec.ts`. **기존 스펙은 한 건도
고치지 않았다** — 이번 회차의 e2e도 전부 additive다(단위 시험은 `drawSession.test.ts`의 걸음
모양 두 줄만 새 타입에 맞췄다). 패치노트는 **블록 2에서 v26 하나로** 묶는다(이번 회차 없음).

### M53-2 — 드로우 대개편 블록 2: 사진 요소·컬러 보드·종이·잠금 (2026-09-06)

M53의 **블록 2**(사진과 색). 블록 1이 깐 바닥(제스처 상태 머신·걸음 묶음·방어
`default`·`[data-draw-chrome]`) 위에 요소 타입 하나와 **additive optional 필드 넷**을
얹었다. 스키마는 여전히 1이고, 이 회차를 모르는 빌드에서 최악의 결말은 「사진 요소
하나가 안 보이는 것」이다(블록 1이 못박은 규칙 그대로).

**① 붙인 사진 = `DrawImage` 요소 (B2).** `{type:'image', x,y,w,h, photoId, opacity?}`.
바이트는 배경·카드 사진과 **완전히 같은 길**이다(`preparePhoto` → 새 id로
`putPhotoBlob` → 그다음에 메타데이터). 워크스페이스 JSON은 요소당 **140바이트**만
늘어난다(M53-fix 실측: 이미지 요소 50개에 1588B → 8586B, 요소당 140.0B — 좌표 넷·
`photoId`·`updatedAt`의 값이다) — **이것이 사진을 요소로 넣어도 안전한 이유의 전부**다. 배경(껍데기)은
그대로 두었다: 「종이」와 「붙인 사진」은 다른 물건이고, 껍데기를 요소로 옮기면 병합
규칙이 바뀐다(M52b의 경고는 여전히 유효하다). 그 대신 §6-15의 불평(「배경은 한 장이고
못 옮긴다」)은 이 요소가 통째로 해소한다.

입력은 셋인데 **문은 하나**다(`insertImage`): 도구 바의 「사진」(label+hidden input),
캔버스 드롭(`dragover`에서 막지 않으면 브라우저가 그 파일을 탭에서 연다), 그리고
붙여넣기. 붙여넣기는 이제 편집기가 열려 있는 동안 언제나 듣고 **배경 시트가 열려
있으면 배경, 아니면 요소**로 갈린다. `clipboardData.files`만 보던 M52b의 코드에
**`items[].getAsFile()` 폴백**을 더했다 — 스크린샷 붙여넣기를 `items`에만 담는
브라우저에서 아무 일도 일어나지 않던 자리다. 놓이는 크기는 **보이는 화면의
60%**(`DRAW_IMAGE_FIT`)이고 자리는 드롭 지점(없으면 뷰 중앙)이다.

**GC 목숨줄 두 곳이 이 회차의 진짜 위험이었다.** `utils/photos.referencedPhotoIds`와
`sync/exportImport.referencedIds`가 배경만 보고 있었다 — 요소 루프를 빠뜨리면 붙인
사진이 **30초 뒤에 사라지고, 화면에는 남아 있다가 새로고침에서 깨진다**(가장 나쁜
실패 모양). 두 곳 다 요소를 훑고, **지운 요소도 센다**: 요소의 삭제는 도장일 뿐이라
30일 동안 되살아날 수 있고(실행취소·상대의 병합), 그 사이에 바이트가 쓸려 가면
되살아난 것은 깨진 사진이다.

**② 렌더는 부모가 맵을 내려 준다.** `DrawElementView`가 훅 없는 순수 프레젠테이션이라는
규칙(그래야 draft 미리보기와 PNG가 같은 함수를 쓴다)을 지키려고, 새 훅
`stores/photoBlobs.usePhotoUrls(ids)`가 `photoId→url` 맵을 만들어 prop으로 내려간다.
요소마다 훅을 하나씩 두면 획 300개짜리 페이지가 리렌더마다 구독 300개를 만든다.

**③ PNG의 특수 경우가 사라졌다.** `svgToPngBlob`의 `backgroundDataUrl?: string`이
`imageDataUrls?: Record<Id,string>`이 되고, 복제본의 **`[data-photo-id]`가 달린 것
전부**가 같은 규칙으로 바이트를 갈아 끼운다(맵에 없는 id는 지운다 — blob: URL은
떨어져 나온 SVG 안에서 막힌다). 배경도 그 속성을 달아서 이제 「그 맵의 한 항목」이다.
경계(`exportBounds`)는 `elementBounds`에 `case 'image'`를 더한 것만으로 자동으로
사진을 감싼다.

**④ 컬러 보드 (C).** 도구 바의 여섯은 그대로 남고(근육 기억), 그 뒤의 팔레트 버튼이
색 시트를 연다: `DRAW_PALETTE` **41색**(12색조×3명도 + 무채색 5, 여섯 색과 값이
같다) · 최근 색 8(`drawSession`의 모듈 메모리) · `<input type="color">`.
`normalizeHex`(순수·시험 대상)가 소문자 `#rrggbb`로 정규화하는 이유는 대소문자 두
벌이면 「최근 색」이 같은 색을 둘로 세기 때문이다. 획의 색과 **채우기 색이 같은
시트**를 쓴다.

**⑤ 채우기·선 스타일 (#2·#4).** `DrawBox.fill`은 M52a부터 모델과 `hitTest`에 이미
있었고 UI만 없었다 — 「스타일」 시트가 그 손잡이다. `dash?: boolean`(사각형·타원·직선·
화살표)과 `heads?: 'end'|'both'`(화살표)는 additive optional이라 옛 빌드가 조용히
무시한다. 촉은 **점선이 되지 않는다**(끊긴 촉은 촉으로 안 보인다), 두 번째 촉은
`arrowHead`의 방향만 뒤집은 같은 함수다. 기본값은 **필드를 만들지 않는다** — 없는 것이
곧 실선이라 저장된 모양이 이 회차 이전과 같다.

**⑥ 종이와 스냅 (#5).** `DrawPage.paper?: 'plain'|'grid'|'dot'`은 제목·배경과 **같은
층의 껍데기**(`putPageShell`)라 평범한 LWW로 갈리고 두 사람에게 같이 보인다.
`'plain'`은 필드를 지운다. 무늬는 SVG `pattern`이고 색이 CSS 변수가 아니라 날 값인
이유는 `png.ts`의 그것과 같다 — 그래서 PNG에도 그대로 나간다. 무늬 한 칸은 격자
넷(32px)이다(8px 무늬는 4000×4000에서 잿빛이 된다). **스냅은 반대로 세션 서랍**의
것이다: 종이는 페이지의 성질이고 스냅은 이 기기의 손버릇이다. 스냅은 **움직인 거리**에
걸린다(요소의 좌표에 걸면 격자에서 벗어나 있던 그림이 첫 픽셀에 튄다). 손글씨는
붙이지 않는다 — 붙이면 손글씨가 아니게 된다.

**⑦ 손글씨 스무딩 (#7).** `strokePath`(Catmull-Rom → 3차 베지에)가 `polyline`을 대신
그린다. **렌더만 바뀐다** — 저장·히트 판정·PNG가 보는 값은 점 배열 그대로라 이미 그린
그림에도 소급된다. 대신 비용이 붙었다: 300획×60점의 path 문자열이 한 프레임에 9.6ms다
(실측, 폰은 그 몇 배). 그래서 `DrawElementView`를 **`memo`로 감쌌다** — 이 컴포넌트가
훅도 이벤트도 없는 순수 프레젠테이션이고 `previewElement`가 손대지 않은 요소는 **같은
객체**를 돌려주므로 얕은 비교가 정확히 성립한다. 그리는 중 매 프레임 300개를 다시
그리던 것이 이제 바뀐 것만 그린다.

**⑧ 잠금 (#10).** `locked?: boolean` additive. 잠긴 요소는 `pickTopElement`·
`marqueeHits`·이동·리사이즈·삭제·스타일에서 전부 빠진다 — **예외는
`pickTopElement(..., includeLocked)` 한 자리**이고, 그 예외가 없으면 잠근 것을 다시 풀
길이 없다. 선택은 「고른 것」과 「움직일 것」으로 갈렸다(`selection` / `movable`):
잠긴 것을 선택 자체에서 빼면 팝오버의 잠금 버튼이 뜰 자리가 없다.

> **그 예외는 이제 둘이다 (M53-fix ②).** 이 회차는 예외를 **Shift+클릭 하나**에만 달았고,
> 그래서 Shift가 없는 기기에서는 한 번 잠근 것을 영영 풀 수 없었다(테스터 2기 확정,
> `lock-*.png`). 이제 **손가락으로 탭하면** 그 자리에 「🔒 잠김 — 풀기」 한 줄이 뜬다
> (`draw-locked-hint` — 마우스에는 안 뜬다: Shift+클릭이라는 길이 이미 있고, 팝오버를 띄우면
> 다음 클릭이 그 위에 떨어진다). 요소는 여전히 안 잡힌다 — 잠금이 하는 일이 그것이므로.

**⑨ 지우개 크기 (#11).** 새 상태를 만들지 않았다 — **굵기 선택을 지우개에서 다시 읽는
것**이다(`eraserRadius`: 2→6px, 4→14px, 8→28px). 「굵게」로 그리다 지우개로 바꾸면 굵게
지워지는 것이 손이 기대하는 일이고, 도구마다 상태를 따로 두면 그 기대가 깨진다.

**신규 파일** `e2e/draw4.spec.ts`(12건). **기존 스펙 변경 둘**: 단위 시험 두 곳의
「모르는 타입」 이름이 `'image'`에서 `'card'`로 옮겨 갔고(진짜 타입이 됐으니), `draw3`의
선택자 한 줄이 `polyline` → `path, polyline`이 됐다(손글씨가 곡선이 됐으니). 그 밖의
스펙은 한 건도 고치지 않았다. 패치노트는 **v26**으로 블록 1과 블록 2를 함께 싣는다.

### M53-fix — 테스터 3기가 확정한 결함 다섯 (2026-09-06)

블록 1·2가 얹힌 그대로의 작업 트리 위에서, 세 갈래 검수(T1 데스크톱 정확성 · T2 폰 터치 ·
T3 동시 편집·GC·문서)가 **재현 스크립트로 확정한** 결함 다섯을 고쳤다. 모델 변경 **0**,
기존 스펙 변경 **0** — 이번 회차도 전부 additive다.

**① 새 페이지가 4000×4000의 왼쪽 위 구석에서 열렸다** (T1 `t8-edge`·`t9-view-probe`).
기전이 얄궂다: 뷰를 서랍에 적는 이펙트가 **첫 커밋에서** `{0,0,1}`을 적었고(그때 캔버스의
크기는 아직 0×0이다), 그 다음 크기가 잡힌 뒤에 도는 중앙 정렬 이펙트가 `rememberedView(page.id)
?? 가운데`에서 방금 적힌 그 오염값을 **「지난 방문의 자리」로** 읽었다. 첫 페이지도, 그 다음
페이지도 영영 구석에서 열린다. 고침은 뷰에 **`settled` 한 칸**을 더한 것이다 — 「자리 잡은
뷰인가」. 자리채움 뷰는 적지 않고, 화면도 그 값 대신 가운데를 본다. 가운데의 산술은 이제
순수 함수 하나다(`tools.centeredView`, 시험 3건): 페이지의 절반에서 화면의 절반을 뺀 자리.

**② 폰에서 잠근 것을 풀 수 없었다** (T2 `lock-*.png`). M53-2 ⑧의 해제 경로가 Shift+클릭
하나뿐이라, Shift가 없는 기기에서 잠금은 **되돌릴 수 없는 상태**였다. 잠긴 것을 손가락으로
탭하면(끌면 여전히 마퀴다) 그 자리에 「🔒 잠김 — 풀기」 한 줄이 뜬다. 요소는 **여전히 안
잡힌다** — 잠금이 하는 일이 그것이므로. 「풀기」는 한 걸음이고 풀린 것은 곧바로 손에
잡혀 있다(다음에 할 일이 그것이다). 이 한 줄은 **손가락일 때만** 뜬다: 마우스에는 이미
Shift+클릭이 있고, 팝오버를 띄우면 그 다음 클릭이 팝오버 위에 떨어진다.

**③ 글자 도구로 캔버스 위쪽을 탭하면 시트가 곧바로 닫혔다** (T2 `ghost-*.png`). 사람에게는
「아무 반응이 없다」로 보이던 자리다. pointerdown이 시트를 여는 순간, 브라우저가 그 뒤에
쏘는 **호환용 click**이 방금 마운트된 `sheet-overlay`(=닫기) 위에 떨어졌다. 두 겹으로
막는다: 텍스트 케이스의 `event.preventDefault()`가 그 합성 click 자체를 없애고, `Sheet`의
오버레이는 **마운트 뒤 300ms 안의 click을 무시**한다(여는 손짓의 뒤끝은 열림 애니메이션
240ms보다 늦지 않고, 사람이 밖을 눌러 닫는 일은 그보다 한참 뒤다 — 「밖을 누르면 닫힌다」는
그대로 산다). 두 번째 겹은 모든 시트가 함께 받는다.

**④ 데스크톱 도구 바의 「확대(+)」가 잘렸다** (T1 `toolbar-1280.png`). 둘째 줄 내용이
`max-w-3xl` 상자보다 넓었다 — 실측 **792px 대 752px**(폰·태블릿 크기에서는 864px). 상자를
768px부터 창 폭에 맡기고(`md:max-w-none`), 데스크톱에서는 다시 좁힌 대신 둘째 줄이
**접히게** 했다(`lg:flex-wrap` — 그 대역의 도구 바는 화면 아래 띠가 아니라 문서 안의
줄이라 키가 늘어도 아무것도 가리지 않는다). 폰(<768px)은 예전 그대로 **가로 스크롤**이다:
390px에서 접으면 도구 바가 화면의 절반을 먹는다. 실측 잘림 0 — 1280·1024·900.

**⑤ 붙인 사진의 진하기 (T1 관찰 ②).** 배경에만 있던 손잡이를 요소에도 줬다. 문은 **같은
문**이다(`clampOpacity`, 0.2~1) — 아래 한계가 0인 슬라이더는 「사진이 사라졌다」로 끝난다.
슬라이더는 「스타일」 시트에 있고, 사진을 고르면 뜨는 팝오버의 「진하기」가 그 문이다.
`applyStyle`을 그대로 쓰지 않은 이유 하나: 그것은 부를 때마다 실행취소 한 걸음을 남기고,
슬라이더는 한 번 끄는 동안 수십 번 값을 바꾼다. 시작할 때의 모습을 ref에 접어 두고 손을
뗄 때 **한 걸음**만 남긴다(획·리사이즈와 같은 규칙: 저장은 손을 떼는 그 한 번).

**신규 파일** `e2e/draw5.spec.ts`(5건 — 데스크톱 셋 + Pixel 5 둘). ②·③은 **폰
컨텍스트에서만 재현된다**(§6-10): 데스크톱 컨텍스트의 뷰포트를 줄이는 것으로는 합성 click도
터치 탭도 일어나지 않는다. 단위는 `centeredView` 3건이 늘었다. 새 testid 여섯
(`draw-locked-hint`·`draw-locked-unlock`·`draw-image-opacity`·`draw-image-opacity-open`·
`draw-image-opacity-value`·`draw-toolbar-styles`)은 전부 **추가**다. **기존 스펙은 한 건도 고치지 않았다.**
패치노트는 v26에 네 줄이 더 붙었고(가운데에서 열림·폰 잠금 풀기·글자 탭·사진 진하기·확대
버튼), 잠금 줄의 문구가 「Shift+클릭」에서 「폰은 탭, 컴퓨터는 Shift+클릭」으로 바뀌었다.

### M54 — 드로우의 기본이 「손」이 되고, 가운데로 돌아오는 문 하나 (2026-09-06)

사용자의 말 두 마디에서 나온 회차다. ① 「어디에 있든 페이지 가운데로 가고 배율을 1로
되돌리는 버튼」 ② 「기본은 아무것도 그리지 않는 손(이동) 모드 — 폰에서 손가락으로 화면을
옮길 때 그림이 그려지면 안 된다」.

**기본 도구가 손이 됐다.** `DRAW_TOOLS`의 첫 칸이 손이고 `defaultTools().tool`도 `'hand'`다.
폰에서 M53까지의 첫 경험은 「옆으로 넘기려다 그었다」였고, 그러면 사람은 그리기를 배우기
전에 되돌리기를 먼저 배워야 한다. 옮기기는 각오 없이 하는 일, 그리기는 마음먹고 하는 일 —
기본은 아무것도 남기지 않는 쪽이다. 손 도구의 동작 자체는 M52a 그대로다(한 손가락 팬,
휠·두 손가락 줌, 획 없음). 숫자 단축키는 배열 순서를 그대로 읽으므로 **한 칸씩 밀렸다**
(1=손, 2=펜 … 4=지우개, 5=선택).

**「가운데」 버튼**(`draw-recenter`, 아이콘 `locate`, 키보드 `0`). 축소·확대와 **같은 span
안**에 서서 셋이 한 덩어리로 접힌다(M53-fix ④의 그 규칙). 자리 계산은 새 페이지가 열릴 때와
**같은 함수**(`tools.centeredView`)라 「처음 열었을 때와 같은 자리」라는 약속이 코드 한 곳에
있다. 서랍(`rememberView`)은 직접 건드리지 않는다 — 뷰가 바뀌면 적는 것은 아래의 effect
하나뿐이고, 길이 둘이 되면 어느 쪽이 마지막인지 아무도 모른다. `0`은 도구 번호가 1부터라
비어 있던 키이고, 입력 중일 때는 물러선다(`isTyping` — 다른 단축키와 같은 문).

**딸린 레이아웃 한 건.** 버튼 하나가 늘면서 도구 바 둘째 줄이 **864→912px**이 됐고, 태블릿
대역(768~1023px, 상자가 창을 다 쓰는 그 대역)에서 900px 기준 28px이 넘쳤다 — M53-fix ④가
못 박아 둔 자리다. 둘째 줄을 `lg:flex-wrap`에서 **`md:flex-wrap`**으로 내려 그 대역에서도
접히게 했고(폰은 예전 그대로 가로 스크롤 — 390px에서 접으면 도구 바가 화면의 절반을 먹는다),
접히면 키가 자라므로 캔버스 밑의 자리채움을 **박힌 7.5rem에서 잰 높이로** 바꿨다
(`ResizeObserver` 하나). 다음에 버튼이 또 붙어도 이 숫자를 고칠 사람은 없다.

**신규 파일** `e2e/draw6.spec.ts`(5건 — 데스크톱 넷 + Pixel 5 하나: 기본이 손이라 끌어도
요소가 0이고 뷰만 움직인다 / 두 번 확대+팬 뒤 버튼 한 번에 배율 1·한가운데 / 키보드 `0`도
같은 일 / 펜을 고르면 예전처럼 그려진다 / 폰에서 손가락 하나로 옆으로 밀어도 선이 없다).
새 testid는 `draw-recenter` 하나, **추가**다. 기존 스펙은 **최소로만** 고쳤다: 다섯 드로우
스펙의 `addPage` 헬퍼에 「펜 고르기」 한 줄(열자마자 그리는 스펙들이라), 두 기기 병합 둘의
2번째 기기에도 같은 한 줄, 그리고 `draw2`의 단축키 숫자(3→4, 4→5, 1이 이제 손)와 새로고침
뒤의 기본 도구(`pen`→`hand`) 기대값. 패치노트는 **v27** 두 줄.

### M55 — 메모 「메시지 복사」 (2026-09-07)

사용자의 한 마디(「메모에서 메세지 복사 기능」)에서 나온 소형 회차. 메인 세션이 직접 구현했다.

**말풍선 메뉴에 「메시지 복사」 줄**(`memo-msg-copy`, 아이콘 `copy`, `POPOVER_ROW_CLASS`)이
삭제 줄 위에 선다. 메뉴의 **주인이 바뀌었다**: M23~M54는 「내 살아 있는 줄」에만 ⋯과
롱프레스가 있었는데(지울 것이 그것뿐이라), 복사는 반대로 **상대가 보낸 주소·가게 이름**이
필요한 일이다. 그래서 `hasMenu = deletable || copyable`(`copyable = !removed && text`) —
글이 있는 살아 있는 줄이면 누구의 것이든 메뉴가 열리고, 그 안의 줄이 사람에 따라 다르다
(내 것: 복사+삭제, 상대 것: 복사만, 사진만 있는 내 줄: 삭제만). `select-none`도 메뉴가 있는
말풍선 전부로 옮겼다 — 길게 누르면 브라우저 글자 선택이 아니라 우리 메뉴가 떠야 하니까.

**클립보드 헬퍼** `utils/clipboard.copyText(text): Promise<boolean>` — `navigator.clipboard.writeText`
먼저, 실패·부재 시 숨긴 textarea + `execCommand('copy')`. 돌려주는 값은 **실제로 들어갔는가**이고
말풍선은 그에 따라 「복사했어요」/「복사하지 못했어요」(`memo-copied`, `data-result=ok|fail`,
`COPIED_MS` 1.6초 뒤 자동 소멸)를 시간 도장 아래 한 줄로 띄운다. 토스트가 아닌 이유: 어느 줄을
복사했는지가 그 줄 곁에 있어야 보인다.

**플레이크 한 건 보강**: 게이트에서 `draw5.spec:92`(한가운데에서 열린다)가 한 번 졌다 — `viewOf`가 캔버스가 크기를 재기 전 `viewBox 0 0 0 0`을 읽어 (0,0)으로 오독(격리 ×3 통과). 헬퍼가 폭이 잡힐 때까지 `expect.poll`로 기다린 뒤 읽도록 보강. M55 diff는 드로우를 건드리지 않았다.

**스펙 한 곳 의미 보존 수정**: `memo.spec` 「남의 말풍선에는 삭제 메뉴가 없다」의
`memo-msg-menu` count 0 → 메뉴를 열어 `memo-msg-copy`는 있고 `memo-msg-delete`는 없음을 확인.
⋯ 버튼의 aria-label이 「메시지 메뉴 (삭제)」에서 「메시지 메뉴 (복사·삭제)」/「(복사)」로
바뀌었다(e2e가 읽지 않는 문자열). 패치노트 **v28** 한 줄.

### M56 — 라즈베리 파이 포팅 (2026-12-25)

**도메인이 곧 여행이다.** `server/site.php`가 요청의 Host로 `config.php`의 `SITES` 한 줄을 찾고,
그 줄이 세션 id와 접속 코드를 정한다. 모르는 도메인은 404, 코드가 틀리면 401, 여러 번 틀린
주소는 429. 모든 PHP가 `tb_enter()` 하나로 들어오고 쓰기는 `tb_write_atomic()` 하나를 쓴다.
`SITES`가 있으면 관리자 화면의 「세션 전환」은 잠긴다 — 도메인이 이미 정했으므로.

**기기의 첫 만남.** 서버를 모르던 기기가 처음 코드를 넣으면 그 기기에 있던 여행이 서버의
세션으로 **따라간다**(`sync/session.ts`). 이미 세션을 아는 기기가 다른 세션을 만나면 따라가지
않고 이름공간을 갈아 끼운다(`sessionSwitch.ts`). 새 도메인은 새 저장소라서, 옛 주소의 기기는
떠나기 전에 「사진 포함 내보내기」를 해야 한다.

**속도 문제의 정체는 KeepAlive였다.** prefork에서 연결 하나가 자리 하나를 5초씩 물고 있었다.
끄고 자리를 32개로 늘렸다. 대화 넷이 흐르는 동안에도 첫 화면(요청 17개)이 0.05초 안쪽이다
(x86 컨테이너에서 잰 값. **파이에서는 아직 재지 않았다**).

**시험.** `server/tests/server_test.py`는 진짜 PHP를 띄우고 가짜 Messages API에 물린다. 배포
컨테이너에 대고도 같은 시험을 돌려 통과했다(경로 앞에 `/api`가 붙는 것만 다르다).

### M57 — 디자인 에셋을 오픈소스로 (2026-12-25)

**표지판 하나.** 카테고리는 어디서나 「색 타일 + 흰 그림」이다(`common/Icon.tsx`의 `EmojiIcon`,
지도 핀은 `design/art.ts`의 `signPinCss`·`signPinInner`). 색 그림은 사람이 **붙이는 것**(드로우
스티커, 맛집 장르)에만 쓴다. 이모지를 UI 아이콘으로 쓰지 않는다 — 기기마다 다르게 보인다.

**저장된 값은 이모지 그대로다.** 그리는 순간에만 바꾸므로 옛 기기와 옛 백업이 섞여도 된다.
표에 없는 글자는 기기의 이모지로 떨어진다. 새 아이콘은 `scripts/gen-design-assets.mjs`의 표에
한 줄 더하고 다시 돌린다(패키지는 의존성에 없다: `npm pack @phosphor-icons/core@2.1.1`,
`@twemoji/svg@15.0.0`을 풀고 경로를 넘긴다). 글꼴은 `scripts/subset-font.sh`.

**글꼴의 `ascent-override`를 지우지 말 것.** 크롬이 위아래 높이를 정수로 반올림해서, 글꼴이
적어 온 값으로는 11·13·15px 글자가 옆 아이콘보다 1px 뜬다. 99%·25%는 우리가 쓰는 크기에서
고른 값이다. 글꼴이나 활자 크기를 바꾸면 다시 골라야 한다.

**라이선스.** Phosphor MIT, Twemoji CC BY 4.0(표기가 조건), Wanted Sans OFL. 글은
`public/licenses/`, 여는 자리는 설정 시트 맨 아래(`licenses`).

### M58 — AI를 Claude로, 그리고 대화 (2026-12-25)

**한 번짜리 묻기·검토 시트가 대화가 됐다.** `AiChatSheet` ↔ `server/chat.php`. 대화는 사람마다
따로 서버에 있고(`sessions/<id>/chats/<사람>/`), 지금 여행의 요약은 **마지막 질문에만** 실린다
(`<trip>…</trip>` — 옛 요약이 쌓이면 모델이 옛 일정을 믿는다). 메모·사진·코멘트는 보내지 않는다.

**끊겨도 답은 남는다.** 서버는 폰이 사라져도 끝까지 써서 저장하고, 앱은 `pending`을 물어 가며
받아 온다. 반대로 답을 받지 못한 질문은 서버도 앱도 **되돌린다** — 질문은 입력칸으로 돌아온다.
한 사람에 답 하나(`.busy` 잠금), 멈춤은 `<id>.stop` 파일.

**카드는 도구로 받는다.** `propose_cards`를 **먼저** 부르게 하고 글은 그 뒤에 쓰게 한다. 도구보다
앞에 쓴 글은 빈 생각 블록으로 돌아올 수 있어서다. 추천 시트(`ai.php`)는 스키마 응답 그대로다.

**퓨즈.** 분당·하루 횟수(`AI_PER_MINUTE`·`AI_PER_DAY`, `config.php`의 `AI_DAILY_LIMIT`), 동시에
흐르는 답의 수, 답 하나의 검색 횟수와 시간 상한이 `server/claude.php` 맨 위에 모여 있다.
거절에 대비한 서버 쪽 대체 모델이 켜져 있다. 구글 지도 쪽은 아무것도 바뀌지 않았다.

### M59 — 적대검증과 사용성 점검 (2026-12-25)

**층은 한 곳에 쌓인다.** 시트·대화상자·메뉴는 전부 `hooks/useLayer.ts`에 자기를 올린다. Escape와
안드로이드 뒤로 가기(`CloseWatcher`)는 맨 위 한 층만 닫는다. 새 층을 만들면 `keydown`을 직접 듣지
말고 이것을 쓴다. 바깥을 눌러 닫히는 팝오버는 `useDismiss`가 둘을 같이 해 준다.

**저장해야 남는 시트에는 `draft`를 준다**(`Sheet`). 글은 시트가 스스로 알아채고, 골라서 바뀌는 값만
호출하는 쪽이 `true`로 알린다. 카드 시트는 연 순간의 값과 견주어 **고친 칸만** 저장한다 — 통째로
저장하면 동행이 그사이 고친 칸을 옛 값으로 되돌린다.

**실패한 저장은 폴링이 다시 올린다**(`syncEngine.pollOnce`). 디바운스는 깨끗함→더러움일 때만 걸리므로
한 번 실패하면 아무도 다시 부르지 않았다. 같은 카드의 같은 칸을 둘이 동시에 고치면 여전히 나중 것이
이긴다(LWW) — 진 쪽에 알려 주지는 않는다.

**화면이 넘어져도 탭 바는 산다**(`ErrorBoundary`, 탭마다 하나와 맨 바깥 하나).

**백업 되돌리기는 `deploy/pi/restore.py`로.** tar만 풀면 버전 번호까지 되돌아가고, 사고 전의 번호를
기억하는 폰은 새 내용을 합치지 않고 덮어쓴다.

**줄 맞춤은 레시피가 맡는다**(`common/formStyles.ts`). 여섯 탭의 머리는 `PAGE_*` 다섯 개를 쓴다 — 새
탭에서 따로 짜면 탭을 옮길 때 제목과 아이콘이 튄다. 입력칸은 버튼과 높이가 같고(44, `lg`에서 36),
글과 보내기가 나란한 곳은 `COMPOSER_INPUT_CLASS`, 고르는 칸은 `common/Select`를 쓴다. 카드와 장부의
첫 줄에 서는 것은 모두 `h-5` 한 칸의 가운데에 선다. 마진으로 1px씩 맞추지 않는다.

**새 여행의 기본 칸은 「할 일」이다.** 이미 있는 여행은 저장된 「할일」을 그대로 쓰고, 이름으로 알아보는
곳(`todo/checklist`)은 둘 다 받는다.

### M60 — 여행마다 다른 일행 (2026-12-25)

**워크스페이스 하나에는 여러 여행이 들어 있고, 한 주소의 일행은 그것을 전부 본다.** 그래서 바깥에서
들어오는 길 둘은 여행 단위로 거른다: 서버끼리는 `deploy/pi/import-data.py --trip`, 파일은 설정의
「가져오기」(`sync/tripSubset.ts` + `ImportTripsSheet`). 두 구현의 규칙은 같아야 한다 — `Workspace`에
`tripId`를 든 맵을 더하면 **양쪽에** 더한다. 빠뜨리면 그 맵은 옮겨지지 않는다(새지는 않는다).

**이름은 기기에 기억한다**(`serverState.ts`). 기본 이름은 두 사람만의 것이라 다른 일행의 화면에
뜨면 틀린 이름이다. 코드를 확인한 답에서 바로 받고, 오프라인에서는 마지막으로 들은 것을 쓴다.

### M61 — 한 여행에 여덟 명까지 (2026-12-25)

**자리(id)와 사람(이름)을 나눈다.** 자리는 `song`·`hoyabom`·`p3`~`p8` 여덟로 고정이고 카드·메모·읽음
기록에 그대로 적힌다. 누가 앉았는지는 세션의 `profiles.json`이 정한다. 자리 목록은 **세 곳이 같아야
한다**: `profile.ts`의 `PROFILE_IDS`, `site.php`의 `TB_PROFILE_IDS`(시험이 둘을 맞춰 본다), 옮기기 도구의
`PEOPLE`. 스키마는 그대로다.

**누가 있는가는 `rosterOf` 하나가 정한다.** 처음 두 자리는 `left`가 아니면 있고, 나머지는 이름이 있어야
있다. 그래서 아무것도 정하지 않은 옛 세션은 예전처럼 둘이다. `left`는 고르는 목록에서만 내리고 이름은
남긴다 — 접속을 막는 것이 아니다(코드는 여행마다 하나다).

`admin.php`의 세션 줄마다 `profiles`가 실린다. 전에는 지금 주소의 것만 실려서, 다른 여행의 빈 칸을
저장하면 그 여행의 이름이 지워졌다. 저장한 기기는 `applyProfiles`로 바로 바뀐다 — `pollOnce`는 저장이
밀려 있으면 조용히 건너뛴다. `MAX_CONFLICT_RETRIES`는 자리 수에 맞춰 8이다.

### M63 — 기본 지도가 구글로 (2026-12-27)

**`Sheet.mapEngine`이 없으면 구글이다.** 전에는 없으면 OSM이었다. 판정은 `map/sheetEngine.ts`의 `sheetEngine`
하나만 하고, 새로 적는 값은 `'osm'`뿐이다(옛 `'google'`도 읽는다). 지도 탭은 「표시」 범위와 상관없이 보고 있는
일정표의 엔진을 따른다. 카드의 「지도에서 선택」과 「위치 확인」은 `SmallMap`이 그린다.

**구글을 못 띄우면 언제나 OSM으로 물러난다.** 키가 없을 때, 스크립트가 막혔을 때, 15초가 지나도 답이 없을 때,
그리고 구글이 키를 거절했을 때다. 거절은 지도가 다 뜬 **뒤에** `gm_authFailure`로 온다. 이 함수의 이름과
동작은 공식 문서로 다시 확인하지 못했다(이 환경에서 막혀 있다).

**위치 확인 창은 카드마다 한 번만 묻는다**(`placeFixQueue`의 `firstAsk`, 기기별). 거의 모든 일정표가 구글이
되면서 배치할 때마다 유료 검색이 나가고 같은 질문이 되풀이될 자리였다.

### M64 — 원본은 NAS로 (2026-12-27)

서버의 SD카드는 원본을 잠시 받아 두는 곳이고 마지막 보관 장소는 NAS다. **앱에는 NAS로 보내는 코드가
없고, 넣지도 않는다.** 폴더, 이름, 두 메모 파일(`_trip.json`, `_nas.json`)은 앱과 NAS 쪽 작업이 함께 지키는
약속이라 `docs/archive-contract.md`부터 고친다.

**이름에 내용 해시가 들어간다.** 서버에서 지워진 `IMG_0001.jpg`의 이름이 비었다고 다시 쓰이면 새 사진이
NAS의 옛 사진을 덮는다. 앱은 원본을 지우지 않고, 여행을 지워도 원본은 남는다.

숫자로만 된 세션 이름은 PHP 배열 키에서 정수가 되어 관리자 화면이 500을 냈다. 폴더 이름을 배열 키로 쓰면
꺼낼 때 `(string)`을 붙인다.

### 1.0 — 정식 버전 (2026-12-27)

버전은 `PATCH_NOTES[0].id` 하나가 정하고 나머지가 따른다(§4-9).

**웹 검색은 모델이 직접 부른다**(`allowed_callers: direct`). 기본값인 코드로 걸러 읽기는 실제 서버에서 출처가
빈 채로 왔다. 문서에는 그럴 때 출처가 어떻게 되는지 적혀 있지 않다.

**일본에서 `TRANSIT`은 빈 답 대신 전 구간 도보를 주기도 한다.** `routeLeg`은 받은 거리와 시간의 속도로
가른다. `routes.legs.steps.travelMode`를 물으면 정확하지만 요금 등급이 오르는지 확인하지 못했다.

### M65 — 통계 탭 (2026-12-27)

일곱 번째 탭. 말과 식은 `docs/stats-spec.md`에 있다. **숫자는 `stats/tripStats` 하나가 주고 화면은 다시 세지
않는다.** 카드의 돈은 저장하지 않고 결산과 같은 함수로 센다. 「따로 있던 외화」의 값(`saved.separate`)은
`saved.lines`에 없으므로 모은 돈에 한 줄을 따로 세워야 합이 맞는다. **그래프의 항목별은 쓴 돈 전부이고, 아래
칸별은 일정에 넣은 카드만이다.** 두 숫자가 다른 것은 잘못이 아니다. 막대는 결산과 같은 `common/AmountBar`다.

**적은 돈은 최상위 맵이 아니라 `Trip.funds`에 있다.** 옛 빌드는 모르는 최상위 키를 버리지만 여행 객체의 모르는
필드는 지킨다. 병합은 줄마다 LWW이고 `trip.updatedAt`은 밀지 않는다. 밀면 여행 이름을 바꾼 사람과 돈을 적은
사람 중 하나가 진다. 지우기는 `deletedAt` 도장이고, 되돌리기는 스냅샷이 아니라 `restoreFund`다. 그 사이에
적은 줄이 남아야 해서다.

**탭 이름은 넘치지 않고 「여…」로 줄어든다.** 그래서 문서의 `scrollWidth`로는 잡히지 않는다. 1024px에서
동기화와 AI를 켜고 이름마다 재는 시험이 `stats.spec`에 있다. 여덟 번째 탭은 이 줄에 들어가지 않는다.

시작 달과 끝 달은 목록에서 고른다. `type="month"`는 데스크톱 사파리와 파이어폭스에서 그냥 글자 칸이 된다.

`updateSheetFlights`는 ✈️ 카드를 지우고 새로 만들어 지출과 메모를 버리고 있었다. 이제 같은 방향의 카드를
고쳐 쓴다.

### M66 — 낸 사람, 이미 낸 돈, 공항에서 오는 길 (2026-12-28)

**`CardExpense.by`는 이제 「낸 사람」이다.** 전에는 적은 사람의 도장이었고 바꿀 수 없었다. 적을 때는
`ExpenseInputRow`에서, 적은 뒤에는 그 줄의 이름을 눌러 바꾼다(`setExpensePayer`). 통계의 사람별 금액도
이 값을 센다. 금액과 내용은 여전히 고치지 못한다.

**AI가 내미는 카드의 `paid`는 지출, `budget`은 예산이다.** 담을 때 `paid`는 `사전 결제` 지출이 된다. 같은
제목의 카드가 이미 있으면 새로 만들지 않고 그 카드에 지출만 적는다. 적었는지도 따로 기억하지 않고 카드에
그 금액의 지출이 있는지로 안다. 두 값 모두 일행의 몫을 합친 금액이라 프롬프트에 인원수를 함께 보낸다.

**✈️ 카드는 공항에 선다.** `map/airports`의 `cardPoint`가 시트에 적힌 공항 코드로 자리를 찾는다. 출발편은
내리는 공항, 귀국편은 타는 공항이다. **읽을 때 채우고 저장하지 않는다.** 카드에 적으면 카드 전체가 새 도장을
받아 상대가 방금 적은 항공권 지출을 이긴다. 그래서 위치 점검과 「위치 지우기」는 이런 카드를 건너뛴다.
지도를 처음 맞출 때도 공항은 뺀다. 시내에서 멀어 돌아다닐 곳이 작아지기 때문이고, 하루만 볼 때는 넣는다.

공항 표(`airportTable.ts`, 압축해서 14.5KB)는 `scripts/gen-airports.mjs`로 만든다. 아시아와 오세아니아는
정기편이 다니는 공항 전부, 나머지는 큰 공항만 있다. 표에 없는 코드는 전처럼 자리가 없다.

**버스나 택시로 가는 다리는 대중교통 답이 비면 찻길을 묻는다**(`RouteStop.byRoad`). 구글은 일본의 버스
노선을 주지 않는다. 이동수단 칸에 있고 제목에 버스, 택시 같은 말이 있는 카드만 그렇다. 열차 구간을 찻길로
그리면 거짓말이라 전처럼 점선으로 둔다.

### M66 이어서 — 함께 묻는 AI 대화 (2026-12-28)

`profile=together`는 여덟 사람과 나란한 아홉 번째 자리다(`chats/together/`). 카드와 영수증에 적히는 사람이
아니므로 `TB_PROFILE_IDS`에는 넣지 않는다. 질문마다 `by`(사람 id)와 `name`을 함께 적는다. **화면은 `by`로 지금
이름을 찾고, `name`은 모델에게 누가 말했는지 알릴 때만 쓴다**(「이름: 질문」).

**공유는 복사가 아니라 옮기기다.** 둘로 갈라지면 어느 쪽에 이어 물어야 하는지 아무도 모른다. 새 자리에 쓰고
나서 옛것을 지우며, 함께 자리에 이미 있으면 덮지 않는다. 답을 듣지 못하고 다시 눌러도 그사이 일행이 이어 물은
것이 남아야 해서다.

**자물쇠는 대화가 아니라 자리마다 하나다.** 일행 한 사람이 답을 받는 동안에는 다른 함께 대화의 묻기와 제목
바꾸기도 409다. 쓰던 답은 저장될 때 파일을 통째로 바꾸므로, 그 사이에 제목을 고치면 하나가 사라진다.

함께 대화는 3초마다 다시 읽는다. 읽은 것이 그대로면 있던 객체를 돌려주어 다시 그리지 않는다. 답을 받는 중이거나
화면이 가려져 있으면 읽지 않는다.

「AI 대화」는 목록이 먼저 열린다. 목록에는 입력칸이 없으므로 「새 대화」는 `flushSync`로 그린 뒤 같은 손짓 안에서
초점을 준다. 나중에 주면 iOS에서 키보드가 올라오지 않는다. 제목을 바꿔도 `updatedAt`은 밀지 않는다. 대화에서
「뒤로」는 목록으로 가고, 목록에서 한 번 더 누르면 닫힌다(`useLayer`).

### M67 — AI 카드에 위치까지 (2026-12-28)

AI가 내미는 카드에는 위치 칸이 없어서, 담아도 지도에 서지 않았다. 이제 모델은 `place`(현지 표기 이름)와
`address`(확인한 주소)를 적고, **좌표는 앱이 지도에 묻는다**. 모델에게 좌표를 받지 않는 이유는 M35·M44와 같다.
추천(`ai.php`)은 웹 검색을 하지 않으므로 `place`만 받는다.

**구글이 먼저다**(`map/spot`의 `findSpot`). 이름과 주소를 함께 묻고, 없으면 이름만으로 한 번 더 묻는다. 구글 키가
없거나 구글이 모를 때만 AI와 OpenStreetMap으로 내려간다. 고르는 사람이 없으므로 지도가 확인하지 못한 AI의
좌표는 버리고, 주소 없이 이름만으로 찾은 곳이 여행지에서 300km를 넘으면 버린다.

**카드는 바로 서고 위치는 뒤에 들어온다**(`stores/cardPlaces`). 시트를 닫아도 계속 찾고, 한 번에 한 장씩만 찾는다.
그사이 사람이 위치를 정했거나 카드를 지웠으면 쓰지 않는다. 찾는 중인지와 못 찾았는지만 메모리에 두고, 위치가
들어갔는지는 카드에게 묻는다. 이미 위치가 있는 카드는 바꾸지 않는다.

위치 없는 카드의 제목은 대화의 여행 자료에도 싣는다. 「위치 넣어 줘」라고 하면 모델이 같은 제목의 카드를 다시
내밀고, 그 줄의 버튼이 「위치 넣기」가 된다. 1.2까지의 대화에 남은 카드에는 `place`가 없어 버튼이 생기지 않는다.

### M68 — 지도에서 길이 한눈에 (2026-12-31)

좁은 동네를 걸어 다닌 날은 오가는 길이 한 줄로 겹치고 화살표가 80px마다 서서 읽을 수 없었다. 예시 그림 세 장을
놓고 사용자가 「선 모양으로 구분」을 골랐다. 색·화살표·비켜 서기는 전부 `map/routeLines.ts`의 순수 함수다.

- **걷기는 동그란 점선, 타는 것은 굵은 실선, 모르는 길은 회색 곧은 점선.** 색은 구간마다 여섯 색을 돌려 쓰고
  뜻이 없다. 이웃한 색(마지막과 처음도)은 색각 이상에서도 갈리는 순서다. 여러 날을 한꺼번에 볼 때는 전처럼 날마다
  한 색이고 화살표와 흰 테두리만 같다. OSM 지도도 한 날만 볼 때는 구간마다 색이 바뀐다.
- **겹치는 길은 11px씩 비켜 선다**(`laneOffsets`). 두 길이 14m 안에서 나란하면 같은 길로 본다. 큰길 양쪽의
  인도처럼 원래 떨어진 거리도 센다: 처음에는 이걸 빼먹어서 비키려던 선이 옆길에 올라탔다. 비키는 폭도 화살표
  간격도 화면의 픽셀이라, 배율이 바뀌면 `idle`에서 자리만 다시 잡는다(선을 새로 만들지 않는다).
- **시간 칩**의 테두리와 그림이 그 구간의 색이다. 구글은 대중교통이 버스인지 전철인지 말해 주지 않으므로(물으면
  필드가 늘어 요금 등급이 오를 수 있다), 버스 그림은 카드가 버스일 때만 나온다.
- **택시 구간은 대중교통을 묻지 않고 바로 찻길을 묻는다.** 자동차 그림 옆에 전철 시간이 붙던 자리다.

`RouteStop.byRoad`는 `true`에서 `'bus' | 'car'`가 됐다(저장되지 않는 값이다). 시험 id는 그대로고 칩에
`data-ride`가 붙었다. 진짜 구글 지도 위의 모양은 아직 보지 못했다.

가끔 실패하던 `notetap.spec`도 고쳤다. 390px 창을 마우스로 누르고 있어서, 메모에 가려진 표식을 찾느라 보드가
스크롤되고 그 스크롤이 메모를 닫았다. 앱은 멀쩡했고, 이제 시험이 손가락 누르기를 쓴다.

### M69 — PC 지도의 핀 옆 카드 (2026-12-31)

폰에서는 핀을 누르면 카드가 화면 아래에서 올라오는 것이 좋았다. 넓은 PC 화면에서는 그 자리가 핀에서 가장 멀었다.
새 파일은 `components/map/pinCards.tsx` 하나고, 카드 핀·내 맛집·주변 맛집이 두 지도에서 같이 쓴다.

- **올리면** 이름·주소·메모·예산 같은 내용만 핀 옆에 뜬다(`PinHover`, 시험 id `pin-hover`). 마우스가 있는 기기에서만
  뜨고, 지도를 끌거나 확대하면 사라진다. 가리킨 핀은 지도 컴포넌트의 state가 아니라 작은 zustand 저장소에 산다.
  Leaflet은 다시 그릴 때마다 핀을 새로 만들어서, 올릴 때마다 지도가 다시 그려지면 가리키던 핀이 사라진다.
- **누르면** 버튼까지 든 카드가 핀 옆에 서고 핀을 따라간다(`MapPopup`). 마우스가 있고 창이 768px 이상일 때다. 그
  밖에는 1.4의 모양 그대로 아래에 선다. 열려 있는 동안만 매 프레임 핀의 자리를 읽는다.
- OSM의 카드 핀은 원래 Leaflet 말풍선이 핀 위에 뜨므로 그대로 두고, 내용만 같은 컴포넌트를 쓴다.
- 브라우저의 노란 이름표(`title`)는 PC에서 뺐다. 같은 이름이 두 번 뜬다. 대신 핀에 `aria-label`이 붙었다.
- 카드·주변 맛집·내 맛집의 팝업은 한 번에 하나만 열린다. 카드 팝업도 `mapLayerSlots`에 들어갔고, 그 전에 쓰던
  `closeToken`은 없앴다. 아래에 겹쳐 뜰 때는 보이지 않던 두 장이 핀 옆에서는 나란히 남았다.
- **「구글에서 검색」**(`directions.webSearchUrl`)이 누른 카드의 길찾기 옆에 섰다. 폰에도 있다. 카드 이름에 주소를
  붙여 웹 검색을 연다. 손으로 찍은 핀의 주소는 좌표라 그때는 여행지를 붙인다. 키도 요금도 없는 링크다. 주변 맛집
  카드에는 이미 「구글 지도 앱에서 보기」가 있어서 넣지 않았다.

가짜 구글은 핀을 제자리에 놓지 않으므로 `pinhover.spec`이 핀을 지도 가운데로 옮겨 놓고 잰다. 진짜 구글 지도에서는
아직 보지 못했다.

## 6. 보류/백로그 (토론·검수에서 합의된 순서)

1. 시트 복제 (M7 토론 합의, 다음 1순위)
2. 카드 전역 검색 (카드 30장+ 시점)
3. 체크리스트 — memo `- [ ]` 렌더 방식(스키마 변경 0안)
4. 결산 확장(일자별 지출 바, 텍스트 복사), 현지통화 소급 표시 확장
5. `--color-ink-faint` 대비 AA 미달(3.1:1) — M9 팔레트 전역 조정 필요 (M19에서 보류)
6. dropTarget의 새벽 존 드롭이 달력상 비인접 다음 행일 때의 잔여 엣지 (M16-fix 5번 항목에 기록)
7. (끝남 — 안드로이드 뒤로 가기는 M59의 `useLayer`가 맡는다)
8. 달력 트윈(daySpend 등) 데드코드 정리 여부 결정
9. 세션 삭제 (M46에서 의도적으로 만들지 않음 — 파괴적, 지금은 서버에서 폴더를 옮기는 일)
10. **모바일 컨텍스트 e2e는 새로 생긴 그물이다 (M51).** 253건 전부가 `Desktop Chrome`
    (`isMobile: false`) 컨텍스트라, `<meta name="viewport">`도 모바일 스케일링도 검사되지
    않았다 — 그것이 「하단 메뉴 소실」이 세 번(M45-fix·M50-fix2·M51) 재발한 구조적 이유다.
    지금 `e2e/viewportfit.spec.ts` 하나만 `isMobile: true`이고, 다른 스펙들은 여전히
    데스크톱 컨텍스트에서 폭만 줄여 검사한다. **폰에서만 나는 증상을 다룰 때는 새 스펙을
    `devices[...]`로 세워야 한다** — 기존 스펙의 뷰포트를 줄이는 것으로는 재현되지 않는다.
11. 640~767px(폴더블 펼침 등)에서는 일정 헤더의 AI 두 개가 물러난다 — 그 대역은 버튼마다
    이름이 붙어(`sm`) 필요 폭이 768px이기 때문(M51의 실측 표). 이름을 좁은 대역에서만
    접는 세 번째 단계를 두면 되돌릴 수 있으나, 실기기가 드물어 미룬다.
12. 시험용 크로미움은 스크롤바를 그리지 않는다. 막대의 개수나 두께를 볼 때는
    `chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] })`로 따로 띄워 잰다 — 보드의 막대가
    두 줄로 보이던 것(1.0에서 고침)을 e2e가 잡지 못한 이유다.
13. ~~M52b — 드로우 다음 회차~~ **끝났다 (2026-09-05)**: 배경 이미지·카드 연결·PNG
    내보내기 셋 다. 용량 상수는 여전히 `src/draw/limits.ts`의 `DRAW_WARN_BYTES`
    **한 줄**(8MB, 서버 10MB 벽의 80%)이다. 남은 것은 아래 15·16번이다.
14. **`photos.spec.ts:200`(사진 포함 백업 왕복)은 전체 스위트 부하에서만 늦는 스펙이다.** 단독 실행은 매번 14s 안에 끝나는데 259건 병렬 실행에서는 「가져왔어요」 알림 대기 15s가 세 번 모자랐다(M50~M51 게이트 4회 중 3회). M51에서 그 대기만 30s로 늘렸다 — 건너뜀이 아니라 기다림. 다시 빨개지면 부하가 아니라 진짜 회귀로 보고 단독 재실행부터. 같은 종류가 하나 더: `pwa.spec.ts:85`는 `navigator.serviceWorker.ready`가 **activating** 순간에도 풀려 부하에서 `activating`을 읽은 적이 있다(M52b 게이트) — statechange로 `activated`까지 기다리도록 견고화.
15. ~~드로우 배경은 페이지당 한 장이고 자리를 옮길 수 없다~~ **해소됐다 (M53-2)**:
    붙인 사진이 **요소**(`DrawImage`)가 되어 여러 장을 옮기고 키우고 겹칠 수 있다.
    배경(껍데기)은 **일부러 그대로 뒀다** — 「종이」와 「붙인 사진」은 다른 물건이고,
    껍데기를 요소로 옮기면 병합 규칙이 바뀐다(M52b의 경고는 여전히 유효하다). 남은
    한 줄: 배경은 여전히 페이지 가운데 고정이다.
16. **드로우 세션 상태(`stores/drawSession`)는 새로고침에서 사라진다** — 의도된 것이지만,
    「폰에서 실수로 새로고침했더니 확대가 풀렸다」는 불평이 나오면 뷰만 `uiPersist` 옆으로
    옮기면 된다(실행취소 스택은 그대로 두어야 한다 — 되돌릴 대상이 이미 상대의 손을 지났을
    수 있다).
17. **드로우 M53의 다음 회차 대기 넷 (M53-2에서 합의된 순서).** ① **템플릿
    페이지**(#9 — 새 페이지에 격자 띠·9칸을 요소로 미리 넣기, 모델 변경 0),
    ② **카드 미리보기 요소**(#12 — `type:'card'`, B2와 같은 하위호환 리스크와 같은
    완화책. 「없으면 흐리게」 렌더와 prop 맵까지 B2가 이미 길을 냈다), ③ **페이지
    썸네일**(#16 — 목록 렌더 비용 때문에 요소 상한 N개만 그리는 절충 필요),
    ④ **회전**(#20 — `elementBounds`의 축평행 가정이 깨지므로 bbox·히트·핸들·PNG가
    전부 회전을 알아야 한다. 넷 중 유일하게 L 크기다).
18. **「그림이 무거워졌다」의 실제 지표는 이제 사진 저장소다.** `DRAW_WARN_BYTES`
    (8MB, `src/draw/limits.ts` 한 줄)는 M53-2로 거의 움직이지 않는다 — 붙인 사진이
    요소당 `photoId` 하나(백 바이트 언저리)만 싣기 때문이다. 진짜 비용은 idb와
    `image.php` 쪽이고 그것은 카드 사진과 **같은 예산**이다. 다음 세션이 이 상수를
    「그림의 무게」로 잘못 읽지 않도록 여기 적어 둔다: 그림이 무거워지는 것은
    획 수(워크스페이스 JSON)와 사진 장수(사진 저장소) **두 축**이고, 경고 한 줄은
    앞의 것만 본다.
19. **사진 blob 저장소(`photoBlobs`, idb `trip-board-photos`)는 세션별로 나뉘지 않는다.**
    M53-fix의 T3가 실측했다: 세션 B에 머무는 동안 도는 GC가 **세션 A의 로컬 blob을 쓸어
    갈 수 있다**(GC는 「지금 워크스페이스가 참조하는 id」만 살리고, 그 워크스페이스는 지금
    세션의 것이다). 그래도 사진이 사라지지는 않는다 — 서버 사본은 `X-Session` 격리로 무사하고,
    세션 A로 돌아오면 `loadPhotoUrl`의 원격 폴백이 다시 받아 온다(**자가치유**). 그래서 이것은
    버그가 아니라 **설계 트레이드오프**로 적어 둔다: 저장소를 세션별로 쪼개면 같은 사진을 두
    번 들고 있게 되고, 오프라인에서 세션을 오간 직후에는 사진 몇 장이 잠깐 다시 받아진다.
    바꾸기로 한다면 그 대가는 idb 용량이다.
20. **M59 사용성 점검에서 나온 제안 — 사용자에게 아직 묻지 않았다.** ① 카드 시트에서 분류 바꾸기,
    ② 새 일정의 시작 시각을 마지막 일정 뒤로, ③ 병합이 내 수정을 덮었을 때 알리기, ④ 데스크톱에서
    AI 대화를 옆에 붙여 두기, ⑤ 시각을 직접 입력하기, ⑥ 지도에서 분류를 켜고 끌 때 확대 상태 유지,
    ⑦ 태블릿에서 더 많은 날 보기, ⑧ 「일정·일정표·시트」로 섞인 말 하나로 맞추기.
21. **알고 있는 화면 한계.** 320px에서는 일자 줄이 두세 줄로 접힌다. 글자를 125%로 키우면 일정의
    접기 단추가 화면 밖으로 나간다. 시트를 연 채 1024px 경계를 넘게 돌리면(태블릿 회전) 시트가 닫힌다.

## 7. 다음 세션 시작 방법 (사용자용 가이드)

**내 PC에서 할 때는 `docs/local-dev.md`를 본다.** 아래는 클라우드 세션에서 할 때다.

1. claude.ai/code (또는 모바일 앱)에서 **새 세션** 생성 → 저장소 `ls9702/claude01` 연결, 브랜치 `claude/mobile-macbook-session-sync-xs40tt`
2. 첫 메시지 예시: **"docs/HANDOFF.md 읽고 이어서 진행. 오늘 할 일: ○○○"**
3. 새 기능은 기존 방식(블록 단위 Opus 위임→검증→커밋→zip 패키지)으로 요청하면 됨
4. 파이 반영: Claude가 주는 zip을 풀고 `docs/deploy-pi.md` 8절대로 다시 올리기 (설정과 데이터는 zip에 없으므로 안전)
5. 토큰·키를 채팅에 올릴 필요 없음 — 전부 파이의 `config/config.php`에만 존재
