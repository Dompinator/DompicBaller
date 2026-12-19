import * as THREE from 'three';
import { BALL_SPECS } from '../config';
import type { FeltTheme, TableGeometry } from '../types';

function configureColorTexture(tex: THREE.CanvasTexture, maxAnisotropy: number): THREE.CanvasTexture {
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/** Deterministic pseudo-random helper for repeatable procedural textures */
function hash2d(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Generates high-resolution equirectangular texture for any billiard ball (0..15).
 * Numbers appear on both opposite sides so rolling balls remain legible from any angle.
 */
export function createBallTexture(ballId: number, maxAnisotropy: number): THREE.CanvasTexture {
  const spec = BALL_SPECS[ballId];
  const width = 512;
  const height = 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const ivory = '#f4f0e4';
  ctx.fillStyle = ivory;
  ctx.fillRect(0, 0, width, height);

  if (spec.group === 'cue') {
    // Classic subtle tournament cue ball with 4 tiny muted red spin dots so rolling reads cleanly
    const dots = [
      [width * 0.25, height * 0.5],
      [width * 0.75, height * 0.5],
      [width * 0.5, height * 0.2],
      [width * 0.5, height * 0.8],
    ];
    ctx.fillStyle = '#b91c1c';
    for (const [dx, dy] of dots) {
      ctx.beginPath();
      ctx.arc(dx, dy, 7.5, 0, Math.PI * 2);
      ctx.fill();
    }
    // Delicate warm shading variation
    const grad = ctx.createRadialGradient(width * 0.5, height * 0.5, 20, width * 0.5, height * 0.5, width * 0.5);
    grad.addColorStop(0, 'rgba(255,255,255,0.08)');
    grad.addColorStop(1, 'rgba(0,0,0,0.04)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    return configureColorTexture(new THREE.CanvasTexture(canvas), maxAnisotropy);
  }

  if (spec.group === 'solid' || spec.group === 'eight') {
    ctx.fillStyle = spec.color;
    ctx.fillRect(0, 0, width, height);
  } else if (spec.group === 'stripe') {
    // Rich horizontal phenolic stripe band across the equator
    const bandTop = height * 0.23;
    const bandHeight = height * 0.54;
    ctx.fillStyle = spec.color;
    ctx.fillRect(0, bandTop, width, bandHeight);
    // Crisp dark edge anti-alias hairline
    ctx.fillStyle = 'rgba(0,0,0,0.08)';
    ctx.fillRect(0, bandTop, width, 1.5);
    ctx.fillRect(0, bandTop + bandHeight - 1.5, width, 1.5);
  }

  // Paint crisp number medallions at u = 0.25 and u = 0.75 (opposite poles on equator)
  const centers = [width * 0.25, width * 0.75];
  const cy = height * 0.5;
  const rx = 42;
  const ry = 42;

  for (const cx of centers) {
    // Subtle rim around medallion
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx + 2, ry + 2, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = ivory;
    ctx.fill();

    // Number typography
    const numStr = String(spec.number);
    ctx.fillStyle = '#111315';
    ctx.font = `700 ${numStr.length > 1 ? 42 : 48}px "Outfit", "Arial", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(numStr, cx, cy + 2);

    // Classic underline beneath 6 and 9 for instant readability
    if (spec.number === 6 || spec.number === 9) {
      ctx.fillRect(cx - 12, cy + 24, 24, 3.5);
    }
  }

  // Subtle vertical specular softness across poles
  const poleShade = ctx.createLinearGradient(0, 0, 0, height);
  poleShade.addColorStop(0, 'rgba(0,0,0,0.08)');
  poleShade.addColorStop(0.15, 'rgba(0,0,0,0)');
  poleShade.addColorStop(0.85, 'rgba(0,0,0,0)');
  poleShade.addColorStop(1, 'rgba(0,0,0,0.08)');
  ctx.fillStyle = poleShade;
  ctx.fillRect(0, 0, width, height);

  return configureColorTexture(new THREE.CanvasTexture(canvas), maxAnisotropy);
}

/**
 * Generates high-resolution tournament wool baize felt texture with subtle fiber weave,
 * overhead light falloff, head string, and spot markers.
 */
export function createFeltTexture(
  theme: FeltTheme,
  table: TableGeometry,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const width = 1024;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // Base overhead billiard lamp radial illumination
  const grad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.5,
    width * 0.08,
    width * 0.5,
    height * 0.5,
    width * 0.62,
  );
  grad.addColorStop(0, theme.feltHex);
  grad.addColorStop(0.75, theme.feltHex);
  grad.addColorStop(1, theme.feltDarkHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle brushed wool weave noise
  const imgData = ctx.getImageData(0, 0, width, height);
  const d = imgData.data;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const n = (hash2d(x, y) - 0.5) * 10;
      // Subtle horizontal nap sheen matching real directional worsted cloth
      const nap = Math.sin(y * 0.85) * 1.4;
      d[idx] = Math.max(0, Math.min(255, d[idx] + n + nap));
      d[idx + 1] = Math.max(0, Math.min(255, d[idx + 1] + n + nap));
      d[idx + 2] = Math.max(0, Math.min(255, d[idx + 2] + n + nap));
    }
  }
  ctx.putImageData(imgData, 0, 0);

  // Subtle cushion edge vignette shadow baked onto felt perimeter
  const edgeW = 28;
  const topV = ctx.createLinearGradient(0, 0, 0, edgeW);
  topV.addColorStop(0, 'rgba(0,0,0,0.34)');
  topV.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = topV;
  ctx.fillRect(0, 0, width, edgeW);

  const botV = ctx.createLinearGradient(0, height - edgeW, 0, height);
  botV.addColorStop(0, 'rgba(0,0,0,0)');
  botV.addColorStop(1, 'rgba(0,0,0,0.34)');
  ctx.fillStyle = botV;
  ctx.fillRect(0, height - edgeW, width, edgeW);

  const leftV = ctx.createLinearGradient(0, 0, edgeW, 0);
  leftV.addColorStop(0, 'rgba(0,0,0,0.32)');
  leftV.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = leftV;
  ctx.fillRect(0, 0, edgeW, height);

  const rightV = ctx.createLinearGradient(width - edgeW, 0, width, 0);
  rightV.addColorStop(0, 'rgba(0,0,0,0)');
  rightV.addColorStop(1, 'rgba(0,0,0,0.32)');
  ctx.fillStyle = rightV;
  ctx.fillRect(width - edgeW, 0, edgeW, height);

  // Tournament table markings (head string line + spots)
  const toU = (x: number) => ((x + table.halfLength) / (table.halfLength * 2)) * width;
  const toV = (z: number) => ((z + table.halfWidth) / (table.halfWidth * 2)) * height;

  // Head string (chalk line)
  const hsX = toU(table.headStringX);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(hsX, 18);
  ctx.lineTo(hsX, height - 18);
  ctx.stroke();

  // Head spot
  ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
  ctx.beginPath();
  ctx.arc(hsX, toV(0), 4.5, 0, Math.PI * 2);
  ctx.fill();

  // Foot spot (classic subtle black/ivory sticker)
  const fsX = toU(table.footSpotX);
  const fsY = toV(0);
  ctx.fillStyle = 'rgba(15, 18, 20, 0.72)';
  ctx.beginPath();
  ctx.arc(fsX, fsY, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.beginPath();
  ctx.arc(fsX, fsY, 3, 0, Math.PI * 2);
  ctx.fill();

  // Subtle center spot
  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.beginPath();
  ctx.arc(width * 0.5, height * 0.5, 3, 0, Math.PI * 2);
  ctx.fill();

  return configureColorTexture(new THREE.CanvasTexture(canvas), maxAnisotropy);
}

/** Rich warm American walnut wood grain texture for table rails and aprons */
export function createWoodTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const width = 1024;
  const height = 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#3a2216';
  ctx.fillRect(0, 0, width, height);

  // Layered smooth longitudinal grain ribbons
  for (let y = 0; y < height; y++) {
    const wave = Math.sin(y * 0.085) * 10 + Math.sin(y * 0.21) * 4;
    const tone = Math.sin((y + wave) * 0.16);
    const r = Math.round(58 + tone * 14 + (hash2d(y, 3) - 0.5) * 8);
    const g = Math.round(33 + tone * 9 + (hash2d(y, 7) - 0.5) * 5);
    const b = Math.round(21 + tone * 6 + (hash2d(y, 11) - 0.5) * 4);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, y, width, 1);
  }

  // Fine dark wood pores
  ctx.strokeStyle = 'rgba(18, 9, 4, 0.22)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 240; i++) {
    const x = hash2d(i, 1) * width;
    const y = hash2d(i, 2) * height;
    const len = 30 + hash2d(i, 3) * 140;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + len * 0.35, y + (hash2d(i, 4) - 0.5) * 4, x + len * 0.7, y + (hash2d(i, 5) - 0.5) * 4, x + len, y);
    ctx.stroke();
  }

  const tex = configureColorTexture(new THREE.CanvasTexture(canvas), maxAnisotropy);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Soft radial contact shadow decal placed underneath each resting ball */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.62)');
  grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.34)');
  grad.addColorStop(0.8, 'rgba(0, 0, 0, 0.08)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}
