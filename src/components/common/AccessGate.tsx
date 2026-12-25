import { useCallback, useEffect, useRef, useState } from 'react';
import { refreshAiCapability } from '../../ai/aiClient';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import {
  accessMessage,
  submitAccessCode,
  takeInviteCode,
  useAccessStore,
  type AccessGate as Gate,
} from '../../sync/access';
import { writeAppliedMarker } from '../../sync/bootstrap';
import { restartSync } from '../../sync/syncEngine';
import Icon from './Icon';
import { INPUT_CLASS, PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from './formStyles';

/**
 * 접속 코드를 묻는 화면 (M56).
 *
 * 「누구세요?」보다 먼저, 앱의 다른 어떤 것보다 먼저 뜬다. 처음 온 기기에는
 * 나가는 문이 없다 — 보여 줄 여행이 아직 없으니 건너뛸 곳도 없다. 이 기기에
 * 이미 여행이 있으면(코드를 바꾼 날, 해제했던 기기) 「나중에」가 생긴다: 그
 * 사본은 이 사람의 것이고, 코드가 없다고 못 보게 할 이유가 없다.
 */
export default function AccessGate({ gate }: { gate: Gate }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const hasLocalTrips = useWorkspaceStore((s) => Object.keys(s.workspace.trips).length > 0);
  const { open, dismiss } = useAccessStore.getState();

  const submit = useCallback(
    async (value: string) => {
      if (value.trim() === '') return;
      setBusy(true);
      setError('');
      try {
        await submitAccessCode(gate.baseUrl, value);
      } catch (err) {
        setError(accessMessage(err));
        setBusy(false);
        return;
      }
      writeAppliedMarker(gate.baseUrl);
      open();
      void restartSync();
      void refreshAiCapability();
    },
    [gate.baseUrl, open],
  );

  // 초대 링크로 들어왔으면 코드를 칠 일이 없다. 실패하면 칸에 남겨 고치게 한다.
  const tried = useRef(false);
  useEffect(() => {
    if (tried.current) return;
    tried.current = true;
    const invited = takeInviteCode();
    if (invited === null) return;
    setCode(invited);
    void submit(invited);
  }, [submit]);

  return (
    <form
      data-testid="access-gate"
      data-reason={gate.reason}
      onSubmit={(event) => {
        event.preventDefault();
        void submit(code);
      }}
      className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-surface px-6"
    >
      <Icon name="luggage" size={24} className="text-ink-faint" />
      <div className="text-center">
        <h1 className="text-display text-ink">
          {gate.reason === 'first' ? '접속 코드를 입력하세요' : '접속 코드가 바뀌었어요'}
        </h1>
        <p className="mt-2 text-label font-normal text-ink-muted">
          {gate.reason === 'first'
            ? '이 기기에서 한 번만 입력하면 돼요.'
            : '새 코드를 입력하면 이어서 동기화돼요. 이 기기의 여행은 그대로 있어요.'}
        </p>
      </div>

      <div className="w-full max-w-sm">
        <input
          data-testid="access-code"
          aria-label="접속 코드"
          aria-invalid={error !== ''}
          aria-describedby="access-error"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          autoFocus
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          className={INPUT_CLASS}
        />
        <p
          id="access-error"
          role="alert"
          data-testid="access-error"
          className="mt-2 min-h-5 text-label font-normal text-danger"
        >
          {error}
        </p>
        <button
          type="submit"
          data-testid="access-submit"
          disabled={busy || code.trim() === ''}
          className={`${PRIMARY_BUTTON_CLASS} mt-2 w-full`}
        >
          {busy ? '확인하는 중' : '들어가기'}
        </button>
        {hasLocalTrips ? (
          <button
            type="button"
            data-testid="access-later"
            onClick={dismiss}
            className={`${SECONDARY_BUTTON_CLASS} mt-2 w-full`}
          >
            나중에 하고 이 기기의 여행 보기
          </button>
        ) : null}
      </div>
    </form>
  );
}
