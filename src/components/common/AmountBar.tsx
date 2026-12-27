interface AmountBarProps {
  amount: number;
  /** 끝까지 차는 값 — 함께 선 줄 가운데 제일 큰 것. */
  max: number;
  /** 아직 쓰지 않은 돈이면 테두리만 그린다. */
  hollow?: boolean;
}

/**
 * 이름과 금액 아래에 서는 막대 (결산·통계). 길이만이 값이다 — 누구·무엇인지는 줄의
 * 표지가 말하므로 색을 나누지 않고, 값은 글자로 읽히므로 화면 읽기에는 없다.
 */
export default function AmountBar({ amount, max, hollow = false }: AmountBarProps) {
  return (
    <div
      aria-hidden="true"
      className={`mt-1 h-2 overflow-hidden rounded-full ${
        hollow ? 'bg-transparent ring-1 ring-line ring-inset' : 'bg-sunken'
      }`}
    >
      {hollow ? null : (
        <div
          className="h-full rounded-full bg-inverse"
          // 아주 작은 값도 점으로는 보이게.
          style={{ width: `${max > 0 ? Math.max((amount / max) * 100, 4) : 0}%` }}
        />
      )}
    </div>
  );
}
