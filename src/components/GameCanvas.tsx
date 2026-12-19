import { useEffect, useRef, useState } from 'react';
import { BilliardsMatchController } from '../game/matchController';
import type { HudSnapshot } from '../game/types';

interface GameCanvasProps {
  onControllerReady: (controller: BilliardsMatchController) => void;
  onHudUpdate: (snapshot: HudSnapshot) => void;
}

export function GameCanvas({ onControllerReady, onHudUpdate }: GameCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const hudCallbackRef = useRef(onHudUpdate);
  const readyCallbackRef = useRef(onControllerReady);
  const [contextLost, setContextLost] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);

  hudCallbackRef.current = onHudUpdate;
  readyCallbackRef.current = onControllerReady;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let controller: BilliardsMatchController | null = null;
    try {
      controller = new BilliardsMatchController({
        container,
        onHudUpdate: (snapshot) => hudCallbackRef.current(snapshot),
        onContextLost: () => setContextLost(true),
        onContextRestored: () => setContextLost(false),
      });
      readyCallbackRef.current(controller);
    } catch (err) {
      setInitError(err instanceof Error ? err.message : 'Unable to initialize 3D WebGL renderer.');
    }

    return () => {
      controller?.dispose();
    };
  }, []);

  return (
    <div className="relative w-full h-full bg-[#101518]">
      <div ref={mountRef} className="w-full h-full" />

      {(contextLost || initError) && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0e1215]/95 p-6 text-center">
          <div className="max-w-sm border border-white/10 bg-[#151b20] p-6">
            <h2 className="font-display text-lg font-semibold text-white">
              {initError ? 'Renderer Unavailable' : 'Display Context Paused'}
            </h2>
            <p className="mt-2 text-sm text-slate-400">
              {initError
                ? initError
                : 'Your browser paused the WebGL graphics context. Refresh the page to resume the match.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
