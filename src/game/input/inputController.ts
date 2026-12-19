import type { Vec2 } from '../types';

export interface InputCallbacks {
  screenToTable: (clientX: number, clientY: number) => Vec2 | null;
  getCuePos: () => Vec2 | null;
  isAimingAllowed: () => boolean;
  isPlacingCue: () => boolean;
  onAimChange: (direction: Vec2) => void;
  onPowerChargeChange: (power: number, charging: boolean) => void;
  onShoot: (power: number) => void;
  onCueDragMove: (pos: Vec2) => void;
  onCuePlaceConfirm: (pos: Vec2) => void;
  onFineAimStep: (angleDeltaRad: number) => void;
  onPowerStep: (delta: number) => void;
  onSpaceShoot: () => void;
}

/**
 * Decoupled mouse, pointer, and keyboard input module for Dompic Billiards.
 * Supports:
 * - Natural cursor aiming over the felt
 * - Click-and-pull back to charge shot power and release to shoot
 * - Clicking to place the cue ball during ball-in-hand
 * - Keyboard fine aiming (Left/Right or A/D), power (Up/Down), and Space to shoot
 */
export class BilliardsInputController {
  private element: HTMLElement;
  private cb: InputCallbacks;

  private activePointerId: number | null = null;
  private isPulling = false;
  private pullStartTable: Vec2 = { x: 0, z: 0 };
  private lockedAimDir: Vec2 = { x: 1, z: 0 };
  private currentChargePower = 0;

  constructor(element: HTMLElement, callbacks: InputCallbacks) {
    this.element = element;
    this.cb = callbacks;
    this.bind();
  }

  private bind(): void {
    this.element.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerCancel);
    this.element.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('keydown', this.handleKeyDown);
  }

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
    if (this.isPulling) {
      this.cancelPull();
    }
  };

  private cancelPull(): void {
    this.isPulling = false;
    this.activePointerId = null;
    this.currentChargePower = 0;
    this.cb.onPowerChargeChange(0, false);
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button === 2) {
      if (this.isPulling) this.cancelPull();
      return;
    }
    if (e.button !== 0) return;

    const pt = this.cb.screenToTable(e.clientX, e.clientY);
    if (!pt) return;

    if (this.cb.isPlacingCue()) {
      this.cb.onCueDragMove(pt);
      this.cb.onCuePlaceConfirm(pt);
      return;
    }

    if (!this.cb.isAimingAllowed()) return;

    const cue = this.cb.getCuePos();
    if (!cue) return;

    const dx = pt.x - cue.x;
    const dz = pt.z - cue.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.015) {
      this.lockedAimDir = { x: dx / dist, z: dz / dist };
      this.cb.onAimChange(this.lockedAimDir);
    }

    this.activePointerId = e.pointerId;
    this.isPulling = true;
    this.pullStartTable = { x: pt.x, z: pt.z };
    this.currentChargePower = 0;
    this.element.setPointerCapture?.(e.pointerId);
    this.cb.onPowerChargeChange(0, true);
  };

  private handlePointerMove = (e: PointerEvent): void => {
    const pt = this.cb.screenToTable(e.clientX, e.clientY);
    if (!pt) return;

    if (this.cb.isPlacingCue()) {
      this.cb.onCueDragMove(pt);
      return;
    }

    if (this.isPulling && e.pointerId === this.activePointerId) {
      // Measure how far the player has pulled BACK opposite the locked aim direction
      const dragX = pt.x - this.pullStartTable.x;
      const dragZ = pt.z - this.pullStartTable.z;
      const pullBackDist = -(dragX * this.lockedAimDir.x + dragZ * this.lockedAimDir.z);
      const maxPullDist = 0.56;
      const power = Math.max(0, Math.min(1, pullBackDist / maxPullDist));
      this.currentChargePower = power;
      this.cb.onPowerChargeChange(power, true);
      return;
    }

    if (!this.cb.isAimingAllowed()) return;
    const cue = this.cb.getCuePos();
    if (!cue) return;

    const dx = pt.x - cue.x;
    const dz = pt.z - cue.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.02) {
      const dir = { x: dx / dist, z: dz / dist };
      this.lockedAimDir = dir;
      this.cb.onAimChange(dir);
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (!this.isPulling || e.pointerId !== this.activePointerId) return;
    const finalPower = this.currentChargePower;
    this.isPulling = false;
    this.activePointerId = null;
    this.currentChargePower = 0;
    this.cb.onPowerChargeChange(finalPower, false);

    // Require a small deliberate pullback before firing so accidental clicks don't scratch
    if (finalPower >= 0.06 && this.cb.isAimingAllowed()) {
      this.cb.onShoot(finalPower);
    }
  };

  private handlePointerCancel = (): void => {
    if (this.isPulling) {
      this.cancelPull();
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.key === 'Escape' && this.isPulling) {
      e.preventDefault();
      this.cancelPull();
      return;
    }

    if (!this.cb.isAimingAllowed() || this.cb.isPlacingCue()) return;

    const step = e.shiftKey ? 0.004 : 0.02;
    switch (e.key) {
      case 'ArrowLeft':
      case 'a':
      case 'A':
        e.preventDefault();
        this.cb.onFineAimStep(-step);
        break;
      case 'ArrowRight':
      case 'd':
      case 'D':
        e.preventDefault();
        this.cb.onFineAimStep(step);
        break;
      case 'ArrowUp':
      case 'w':
      case 'W':
        e.preventDefault();
        this.cb.onPowerStep(0.05);
        break;
      case 'ArrowDown':
      case 's':
      case 'S':
        e.preventDefault();
        this.cb.onPowerStep(-0.05);
        break;
      case ' ':
        e.preventDefault();
        this.cb.onSpaceShoot();
        break;
    }
  };

  public dispose(): void {
    this.element.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerCancel);
    this.element.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('keydown', this.handleKeyDown);
  }
}
