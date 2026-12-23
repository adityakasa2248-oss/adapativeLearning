interface CycleRingProps {
  attempted: number;
  total: number;
  cycleNumber: number;
  accentHex?: string;
  size?: number;
}

export function CycleRing({
  attempted,
  total,
  cycleNumber,
  accentHex = '#1D4ED8',
  size = 112,
}: CycleRingProps) {
  const strokeWidth = 8;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const ratio = total > 0 ? Math.min(1, Math.max(0, attempted / total)) : 0;
  const dashOffset = circumference * (1 - ratio);

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
      aria-label={`Cycle ${cycleNumber}: ${attempted} of ${total} questions attempted`}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#E2E8F0"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={accentHex}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          style={{ transition: 'stroke-dashoffset 220ms cubic-bezier(0.16, 1, 0.3, 1)' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="font-mono text-lg font-semibold text-slate-900 tabular-nums leading-none">
          {attempted}/{total}
        </span>
        <span className="mt-1 text-xs text-slate-500 whitespace-nowrap">
          Cycle {cycleNumber}
        </span>
      </div>
    </div>
  );
}
