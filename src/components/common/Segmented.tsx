interface SegmentedProps<T extends string> {
  value: T;
  options: readonly (readonly [value: T, label: string, testId: string])[];
  onChange: (next: T) => void;
}

/** 둘 중 하나 — 시트 마법사의 그 모양. 누르는 자리만 상자 높이(44px)까지 넓힌다. */
export default function Segmented<T extends string>({ value, options, onChange }: SegmentedProps<T>) {
  return (
    <div className="flex w-full rounded-md bg-sunken p-1">
      {options.map(([option, label, testId]) => (
        <button
          key={option}
          type="button"
          data-testid={testId}
          aria-pressed={value === option}
          onClick={() => onChange(option)}
          className={[
            'relative flex h-9 min-w-0 flex-1 items-center justify-center rounded-md text-label',
            "before:absolute before:-inset-y-1 before:inset-x-0 before:content-['']",
            'transition-colors duration-[140ms] ease-quick',
            value === option ? 'bg-surface text-ink shadow-raise' : 'text-ink-muted',
          ].join(' ')}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
