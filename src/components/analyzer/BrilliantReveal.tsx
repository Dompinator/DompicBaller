import { Play, X } from 'lucide-react';

interface BrilliantRevealProps {
  shotNumber: number;
  player: 1 | 2;
  proof: string;
  onWatchSequence: () => void;
  onClose: () => void;
}

/**
 * High-impact, rare reveal overlay reserved strictly for proven !! BRILLIANT shots.
 */
export function BrilliantReveal({
  shotNumber,
  player,
  proof,
  onWatchSequence,
  onClose,
}: BrilliantRevealProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#041210]/85 p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Brilliant Shot Reveal"
      onClick={onClose}
    >
      {/* Expanding crystalline turquoise shock rings */}
      <div className="pointer-events-none absolute flex items-center justify-center">
        <div
          className="h-56 w-56 rounded-full border-2 border-[#00e5c7]/60 animate-brilliant-ring"
        />
      </div>

      <div
        className="relative z-10 w-full max-w-md border border-[#00e5c7]/60 bg-[#071c19] p-8 text-center shadow-2xl animate-brilliant-pop"
        onClick={(e) => e.stopPropagation()}
        style={{ boxShadow: '0 0 60px rgba(0, 229, 199, 0.25)' }}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded text-[#7fece0]/70 hover:bg-white/10 hover:text-white cursor-pointer"
          aria-label="Close reveal"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-xl bg-[#00e5c7] font-mono text-3xl font-bold text-[#051815] shadow-lg">
          !!
        </div>

        <p className="mt-4 text-xs font-medium text-[#7fece0]">
          Shot #{shotNumber} · Player {player}
        </p>

        <h2 className="mt-1 font-display text-4xl font-bold tracking-tight text-[#00e5c7]">
          BRILLIANT !!
        </h2>

        <p className="mt-3 text-sm leading-relaxed text-[#d9f9f5]">
          {proof}
        </p>

        <div className="mt-6 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={onWatchSequence}
            className="flex items-center gap-1.5 rounded-md bg-[#00e5c7] px-5 py-2 text-sm font-semibold text-[#051815] transition-colors hover:bg-[#49f3dc] cursor-pointer whitespace-nowrap"
          >
            <Play className="h-4 w-4" />
            <span>Watch Sequence</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[#00e5c7]/35 bg-transparent px-4 py-2 text-sm font-medium text-[#b5f6ee] hover:bg-white/5 cursor-pointer whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}
