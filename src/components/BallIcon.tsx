import { BALL_SPECS } from '../game/config';

interface BallIconProps {
  id: number;
  size?: number;
  dimmed?: boolean;
}

export function BallIcon({ id, size = 18, dimmed = false }: BallIconProps) {
  const spec = BALL_SPECS[id];
  if (!spec) return null;

  const isStripe = spec.group === 'stripe';
  const fill = spec.group === 'cue' ? '#f4f0e4' : spec.color;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={dimmed ? 'opacity-25 shrink-0' : 'shrink-0'}
      aria-label={`Ball ${spec.number}`}
    >
      <defs>
        <clipPath id={`ball-clip-${id}`}>
          <circle cx="12" cy="12" r="10.5" />
        </clipPath>
      </defs>
      <circle cx="12" cy="12" r="10.5" fill={isStripe ? '#f4f0e4' : fill} />
      {isStripe && (
        <rect
          x="1"
          y="6.2"
          width="22"
          height="11.6"
          fill={fill}
          clipPath={`url(#ball-clip-${id})`}
        />
      )}
      {spec.number > 0 && (
        <>
          <circle cx="12" cy="12" r="4.8" fill="#f4f0e4" />
          <text
            x="12"
            y="12.5"
            textAnchor="middle"
            dominantBaseline="central"
            fill="#111315"
            fontSize="7.4"
            fontWeight="700"
            fontFamily="Outfit, Arial, sans-serif"
          >
            {spec.number}
          </text>
        </>
      )}
      {/* Subtle phenolic specular sheen */}
      <ellipse cx="8.6" cy="7.6" rx="3.4" ry="2" fill="rgba(255,255,255,0.28)" transform="rotate(-24 8.6 7.6)" />
      <circle cx="12" cy="12" r="10.5" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="0.9" />
    </svg>
  );
}
