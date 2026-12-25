import { useState } from 'react';
import { useAiEnabled } from '../../ai/aiSettings';
import Icon from '../common/Icon';
import AiChatSheet from './AiChatSheet';
import { PAGE_ICON_BUTTON_CLASS, withoutWidth } from '../common/formStyles';

/**
 * The ✨ next to the sync chip — the one AI entry point that is not about the
 * screen you are on (M11).
 *
 * Renders nothing at all unless {@link useAiEnabled}. That is the whole guard:
 * a GitHub Pages build, a device with sync off, or a server without an AI key
 * never sees an AI control, so nobody is offered a feature that cannot run.
 *
 * Same shape as `SyncStatusChip`'s dot variant so the two sit as a pair.
 */
export default function AiAskButton() {
  const enabled = useAiEnabled();
  const [open, setOpen] = useState(false);

  if (!enabled) return null;

  return (
    <>
      <button
        type="button"
        data-testid="ai-ask-open"
        onClick={() => setOpen(true)}
        aria-label="AI 대화"
        title="AI 대화"
        className={`${withoutWidth(PAGE_ICON_BUTTON_CLASS)} w-9 grid-flow-col gap-1 text-label lg:w-auto lg:px-3`}
      >
        <Icon name="sparkle" size={20} />
        <span className="hidden lg:inline">AI 대화</span>
      </button>

      {open ? <AiChatSheet onClose={() => setOpen(false)} /> : null}
    </>
  );
}
