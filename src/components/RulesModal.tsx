import { X } from 'lucide-react';

interface RulesModalProps {
  open: boolean;
  onClose: () => void;
  recentShots: Array<{
    shotNumber: number;
    player: 1 | 2;
    summary: string;
    pocketedCount: number;
    hasFoul: boolean;
  }>;
  recordedShots: number;
  onExportLog: () => void;
}

export function RulesModal({
  open,
  onClose,
  recentShots,
  recordedShots,
  onExportLog,
}: RulesModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Controls and Rules"
    >
      <div
        className="w-full max-w-lg border border-white/12 bg-[#141a1f] p-6 text-slate-200 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <h2 className="font-display text-lg font-semibold text-white">Controls &amp; 8-Ball Rules</h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded text-slate-400 transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-5 text-sm leading-relaxed text-slate-300">
          <div>
            <h3 className="font-semibold text-white">Shooting &amp; Aiming</h3>
            <ul className="mt-1.5 space-y-1 text-slate-400">
              <li>Move your mouse over the table to aim the cue stick and ghost-ball guide.</li>
              <li>Click and drag backward away from the cue ball to charge power, then release to shoot. Right-click or press Escape to cancel.</li>
              <li>You can also adjust the power slider in the bottom bar and click Shoot (or press Space).</li>
              <li>Use Left/Right arrows (or A/D) for fine aiming and Shift for micro-adjustments.</li>
            </ul>
          </div>

          <div>
            <h3 className="font-semibold text-white">Standard 8-Ball Rules</h3>
            <ul className="mt-1.5 space-y-1 text-slate-400">
              <li>Both Player 1 and Player 2 alternate turns on this table.</li>
              <li>The table stays open after the break. The first legal pocketed ball assigns Solids (1–7) and Stripes (9–15).</li>
              <li>Hit your own group first and either pocket a ball or drive any ball to a cushion.</li>
              <li>Scratches, wrong first contact, or missing all balls awards ball-in-hand. Scratches on the break restrict placement behind the head string line.</li>
              <li>Clear all 7 balls of your group, then legally pocket the 8-ball to win. Pocketing it early or fouling on the 8-ball loses the rack.</li>
            </ul>
          </div>

          {recordedShots > 0 && (
            <div className="border-t border-white/10 pt-4">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-white">
                  Shot Log <span className="ml-1 font-mono text-xs font-normal text-slate-400">({recordedShots} recorded)</span>
                </h3>
                <button
                  type="button"
                  onClick={onExportLog}
                  className="text-xs font-medium text-[#d9a043] hover:text-[#ebb75e] cursor-pointer whitespace-nowrap"
                >
                  Download JSON
                </button>
              </div>
              <div className="mt-2 max-h-32 space-y-1 overflow-y-auto pr-1 text-xs font-mono">
                {recentShots.map((s) => (
                  <div key={s.shotNumber} className="flex items-center justify-between gap-2 text-slate-400">
                    <span className="truncate">
                      #{s.shotNumber} · P{s.player} · {s.summary}
                    </span>
                    {s.hasFoul && <span className="text-red-400 shrink-0">Foul</span>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
