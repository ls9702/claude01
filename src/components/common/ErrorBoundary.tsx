import { Component, type ReactNode } from 'react';
import { PRIMARY_BUTTON_CLASS } from './formStyles';

/**
 * 화면을 그리다 난 오류를 그 자리에 가둔다.
 *
 * 이것이 없으면 React는 앱 전체를 걷어 낸다. 탭 바까지 사라진 흰 화면에서는 다른
 * 탭으로 갈 수도, 무슨 일인지 알 수도 없다. 데이터는 기기에 그대로 있으므로 그렇게
 * 말해 주고, 새로 고칠 길을 하나 둔다.
 */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        data-testid="view-error"
        className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center"
      >
        <p className="text-title text-ink">화면을 열다가 문제가 생겼어요</p>
        <p className="text-label font-normal text-ink-muted">
          저장된 여행은 그대로예요. 새로 고치면 대개 다시 열려요.
        </p>
        <button type="button" onClick={() => location.reload()} className={PRIMARY_BUTTON_CLASS}>
          새로 고침
        </button>
      </div>
    );
  }
}
