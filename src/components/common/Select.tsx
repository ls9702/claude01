import type { ComponentProps } from 'react';
import Icon from './Icon';
import { INPUT_CLASS, withoutMarginTop, withoutPadX } from './formStyles';

const SELECT_CLASS = `${withoutPadX(withoutMarginTop(INPUT_CLASS))} appearance-none pl-3 pr-10`;

/**
 * 네이티브 `<select>`에 앱의 화살표만 씌운 것.
 *
 * 브라우저가 그리는 모양은 안쪽 여백과 화살표 자리가 제멋대로라, 위아래 입력칸과
 * 글자가 시작하는 자리도 오른쪽 끝도 맞지 않는다. 고르는 목록은 여전히 OS의 것이다.
 */
export default function Select({ className = '', ...props }: ComponentProps<'select'>) {
  return (
    <div className={`relative ${className}`}>
      <select {...props} className={SELECT_CLASS} />
      <Icon
        name="chevron-down"
        size={16}
        className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-faint"
      />
    </div>
  );
}
