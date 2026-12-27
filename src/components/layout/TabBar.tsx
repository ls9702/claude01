import { useMemo } from 'react';
import { useIsDesktop } from '../../hooks/useMediaQuery';
import { useProfileStore } from '../../profile/profile';
import { unreadMemos } from '../../read/readState';
import { TAB_IDS, TAB_LABELS, useUiStore, type TabId } from '../../stores/uiStore';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import AiAskButton from '../ai/AiAskButton';
import Icon, { type IconName } from '../common/Icon';
import PatchNotesButton from '../common/PatchNotesButton';
import PhotoArchiveButton from '../common/PhotoArchiveButton';
import SyncStatusChip from '../common/SyncStatusChip';
import { UNREAD_BADGE_CLASS } from '../common/formStyles';

const TAB_ICONS: Record<TabId, IconName> = {
  trips: 'luggage',
  board: 'board',
  timeline: 'calendar',
  map: 'map',
  memo: 'chat',
  draw: 'palette',
  stats: 'chart',
};

/**
 * Bottom tab bar on mobile; a top bar from `lg` (≥1024px) up.
 *
 * **The tab row holds tabs and nothing else** (M9 §3.3): exactly seven
 * cells, seven `role="tab"`s (드로우 joined in M52a, 통계 in M65). The sync
 * indicator is not a tab, so on desktop it lives in a utility zone pushed to the right, and
 * on mobile each view renders it above its own content instead. (백업 경고는
 * M26부터 동기화 설정 시트 안에만 있다.)
 *
 * The one thing a tab is allowed to carry is news about itself: 메모 wears the
 * count of lines the other person wrote and this person has not read (M24).
 * It rides *inside* the tab's own button, so the row is still seven cells
 * and seven `role="tab"`s.
 */
export default function TabBar() {
  const activeTab = useUiStore((s) => s.activeTab);
  const setTab = useUiStore((s) => s.setTab);
  const isDesktop = useIsDesktop();

  const workspace = useWorkspaceStore((s) => s.workspace);
  const profileId = useProfileStore((s) => s.profileId);
  const unread = useMemo(() => unreadMemos(workspace, profileId).total, [workspace, profileId]);

  return (
    <nav
      aria-label="주요 탭"
      data-testid="tab-bar"
      className={[
        // 아래쪽(폰) 바는 불투명이다. 반투명+`backdrop-blur`였는데, 안드로이드
        // 크롬이 고정 요소의 backdrop-filter를 합성 레이어가 많은 화면(일정
        // 그리드의 sticky+블러) 위에서 아예 그리지 않는 버그가 있어 탭 바가
        // 통째로 사라졌다(M45-fix). 블러는 장식이고 탭 바는 출구다 — 출구가
        // 장식 때문에 사라질 수는 없다. `lg`의 위쪽 바는 데스크톱 전용이라
        // 반투명·블러를 그대로 둔다.
        'fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface',
        // 탭 바를 **가시 뷰포트** 아래에 못 박는다 (M51). `bottom-0`은 늘어난
        // 레이아웃 뷰포트를 따라가서 화면 63px 아래에 그려질 수 있다 — 안드로이드
        // 실기기에서 「하단 메뉴가 사라졌다」의 정체가 그것이었다. 규칙은
        // `index.css`의 `.tb-vp-bottom`에 있고 `lg` 미만에서만 켜진다(위쪽 바가
        // 되는 데스크톱에는 해당 없음). 앞의 `bottom-0`은 `dvh` 미지원 브라우저의
        // 몫으로 그대로 남겨 둔다.
        'tb-vp-bottom',
        'lg:bg-surface/92 lg:backdrop-blur',
        'pb-[env(safe-area-inset-bottom)]',
        // From `lg` the bar is at the *top*, so that is where the inset goes —
        // and `tb-safe-top` adds the same amount under it, so the two agree.
        'lg:inset-x-0 lg:top-0 lg:bottom-auto lg:border-t-0 lg:border-b lg:pb-0',
        'lg:pt-[env(safe-area-inset-top)]',
      ].join(' ')}
    >
      {/* 일곱 칸 (M65). `lg` 아래에서는 균등 격자라 한 칸이 화면 폭의 1/7이고,
          가장 긴 「드로우」(33px)도 320px 화면의 한 칸(45px)에 들어간다. 활자는
          일곱이 모두 같다 — 하나만 작으면 그 칸만 아래로 처져 보인다. */}
      <div className="mx-auto grid max-w-3xl grid-cols-7 lg:flex lg:h-14 lg:max-w-none lg:items-center lg:gap-1 lg:px-4">
        {/* 로고는 첫 화면으로 가는 문이다. 폰에는 없다 — 아래쪽 바의 첫 칸이 여행이다. */}
        <button
          type="button"
          data-testid="home-logo"
          aria-label="Trip Board, 첫 화면으로"
          onClick={() => {
            setTab('trips');
            window.scrollTo(0, 0);
          }}
          className="-ml-2 mr-2 hidden h-10 shrink-0 select-none items-center gap-2 rounded-md px-2 text-title text-ink transition-colors duration-[140ms] ease-quick hover:bg-sunken lg:flex"
        >
          <img
            src={`${import.meta.env.BASE_URL}icons/icon.svg`}
            alt=""
            width={28}
            height={28}
            className="h-7 w-7"
          />
          Trip Board
        </button>

        {TAB_IDS.map((tab) => {
          const active = tab === activeTab;
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`tab-${tab}`}
              onClick={() => setTab(tab)}
              className={[
                'relative flex h-14 min-w-0 flex-col items-center justify-center gap-1 text-micro',
                'transition-colors duration-[140ms] ease-quick',
                // 1024px에서 동기화와 AI를 켜면 오른쪽 유틸 존이 300px이다. 여백이
                // `px-4`면 일곱 이름이 모두 「여…」로 잘린다.
                'lg:h-9 lg:flex-row lg:gap-2 lg:rounded-full lg:px-3 lg:text-label xl:px-4',
                active
                  ? 'text-ink lg:bg-inverse lg:text-surface'
                  : 'text-ink-faint hover:text-ink-muted lg:text-ink-muted lg:hover:bg-sunken',
              ].join(' ')}
            >
              {active ? (
                <span
                  aria-hidden="true"
                  className="absolute top-0 h-[2px] w-8 rounded-full bg-ink lg:hidden"
                />
              ) : null}
              <Icon name={TAB_ICONS[tab]} size={24} filled={active} className="lg:hidden" />
              <Icon name={TAB_ICONS[tab]} size={16} filled={active} className="hidden lg:block" />
              <span className="max-w-full truncate">{TAB_LABELS[tab]}</span>
              {/* 아래쪽 바에서는 아이콘 어깨 위에(절대), 위쪽 바에서는 라벨
                  뒤에(정적) 붙는다 — 같은 배지 하나가 두 배치를 다 산다. */}
              {tab === 'memo' && unread > 0 ? (
                <span
                  data-testid="memo-tab-badge"
                  data-count={unread}
                  title={`안 읽은 메모 ${unread}개`}
                  className={`${UNREAD_BADGE_CLASS} absolute left-[calc(50%+0.375rem)] top-1.5 lg:static`}
                >
                  {unread > 9 ? '9+' : unread}
                </span>
              ) : null}
            </button>
          );
        })}

        {/* Desktop only. Below `lg` these two ride above the active view — a
            tab bar with things in it that are not tabs is not a tab bar. */}
        {isDesktop ? (
          <div className="ml-auto flex items-center gap-2">
            {/* 사진 보관 (M46) — 유틸 존의 첫 자리. 패치노트·AI와 같은 34px
                아이콘 버튼 하나이고, 서버가 없는 기기에서는 스스로 사라진다. */}
            <PhotoArchiveButton />
            <PatchNotesButton />
            <AiAskButton />
            <SyncStatusChip />
          </div>
        ) : null}
      </div>
    </nav>
  );
}
