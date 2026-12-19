import { MOVE_CLASSIFICATION_SCHEMA } from '../../game/history/classifications';
import type { MoveClassificationCode } from '../../game/types';

interface ClassificationBadgeProps {
  code: MoveClassificationCode;
  size?: 'sm' | 'md' | 'lg';
  showLabel?: boolean;
}

export function ClassificationBadge({
  code,
  size = 'md',
  showLabel = false,
}: ClassificationBadgeProps) {
  const meta = MOVE_CLASSIFICATION_SCHEMA[code];
  const isBrilliant = code === 'BRILLIANT';

  const boxSize =
    size === 'sm'
      ? 'h-5 min-w-[26px] px-1 text-[10px]'
      : size === 'lg'
        ? 'h-9 min-w-[44px] px-2.5 text-sm'
        : 'h-6 min-w-[32px] px-1.5 text-xs';

  return (
    <span className="inline-flex items-center gap-2 shrink-0 whitespace-nowrap">
      <span
        className={`inline-flex items-center justify-center rounded font-mono font-bold tracking-tight border ${boxSize}`}
        style={{
          backgroundColor: meta.color,
          color: meta.textColor,
          borderColor: meta.borderColor,
          boxShadow: isBrilliant ? '0 0 14px rgba(0, 229, 199, 0.45)' : undefined,
        }}
        title={meta.label}
      >
        {meta.symbol}
      </span>
      {showLabel && (
        <span
          className="font-display font-bold tracking-wide uppercase"
          style={{
            color:
              code === 'TOTAL_FUCK_UP'
                ? '#e2e8f0'
                : code === 'BRILLIANT'
                  ? '#00e5c7'
                  : meta.borderColor,
            fontSize: size === 'lg' ? '15px' : '12px',
          }}
        >
          {meta.label}
        </span>
      )}
    </span>
  );
}
