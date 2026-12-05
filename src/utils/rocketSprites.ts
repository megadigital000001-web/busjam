import * as THREE from 'three';
import rocketFleetSheetUrl from '../assets/images/rocket_fleet_sprites_1796462234845.jpg';
import rocketFlameSheetUrl from '../assets/images/rocket_flame_sheet_1796462235673.jpg';
import rocketSmokeSheetUrl from '../assets/images/rocket_smoke_sheet_1796462236021.jpg';
import { BusColor } from '../types/game';

const FLEET_COLOR_ORDER: BusColor[] = ['green', 'cyan', 'white', 'orange', 'yellow'];

let rocketCanvases: Record<BusColor, HTMLCanvasElement> | null = null;
let rocketDataUrls: Partial<Record<BusColor, string>> = {};
let fleetLoading = false;
let fleetListeners: Array<() => void> = [];

let flameBaseCanvas: HTMLCanvasElement | null = null;
let flameLoading = false;
let flameListeners: Array<(canvas: HTMLCanvasElement) => void> = [];

let smokeBaseCanvas: HTMLCanvasElement | null = null;
let smokeLoading = false;
let smokeListeners: Array<(canvas: HTMLCanvasElement) => void> = [];

/**
 * Flood-fills dark background pixels from the outer edges of a sprite cell
 * so dark interior features (blue porthole windows, dark fin trim) stay 100% opaque.
 */
function floodFillKeyDarkBackground(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const visited = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let sp = 0;

  const isBg = (idx4: number) => {
    const r = d[idx4];
    const g = d[idx4 + 1];
    const b = d[idx4 + 2];
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    return maxC <= 46;
  };

  const pushIfBg = (x: number, y: number) => {
    const p = y * w + x;
    if (visited[p]) return;
    if (isBg(p * 4)) {
      visited[p] = 1;
      stack[sp++] = p;
    }
  };

  for (let x = 0; x < w; x++) {
    pushIfBg(x, 0);
    pushIfBg(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    pushIfBg(0, y);
    pushIfBg(w - 1, y);
  }

  while (sp > 0) {
    const p = stack[--sp];
    d[p * 4 + 3] = 0;
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) pushIfBg(x - 1, y);
    if (x + 1 < w) pushIfBg(x + 1, y);
    if (y > 0) pushIfBg(x, y - 1);
    if (y + 1 < h) pushIfBg(x, y + 1);
  }

  // Soft 1px edge anti-aliasing around the keyed border
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      if (visited[p]) continue;
      if (
        visited[p - 1] ||
        visited[p + 1] ||
        visited[p - w] ||
        visited[p + w]
      ) {
        const i = p * 4;
        const maxC = Math.max(d[i], d[i + 1], d[i + 2]);
        if (maxC < 78) {
          d[i + 3] = Math.round(Math.max(0, Math.min(255, ((maxC - 36) / 42) * 255)));
        }
      }
    }
  }

  ctx.putImageData(img, 0, 0);
}

export function ensureRocketFleetSprites(onReady?: () => void): boolean {
  if (rocketCanvases) return true;
  if (onReady) fleetListeners.push(onReady);
  if (fleetLoading) return false;
  fleetLoading = true;

  const img = new Image();
  img.onload = () => {
    const w = img.naturalWidth || 1376;
    const h = img.naturalHeight || 768;
    const colW = w / 5;
    const outW = 192;
    const outH = 256;

    const map = {} as Record<BusColor, HTMLCanvasElement>;
    FLEET_COLOR_ORDER.forEach((color, idx) => {
      const c = document.createElement('canvas');
      c.width = outW;
      c.height = outH;
      const ctx = c.getContext('2d')!;

      // Crop inside each vertical column to exclude faint column boundaries
      const sx = colW * idx + colW * 0.06;
      const sw = colW * 0.88;
      const sy = h * 0.14;
      const sh = h * 0.76;

      ctx.clearRect(0, 0, outW, outH);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
      floodFillKeyDarkBackground(ctx, outW, outH);

      map[color] = c;
      rocketDataUrls[color] = c.toDataURL('image/png');
    });

    rocketCanvases = map;
    const listeners = fleetListeners;
    fleetListeners = [];
    listeners.forEach((cb) => cb());
  };
  img.src = rocketFleetSheetUrl;
  return false;
}

export function getRocketSpriteUrl(color: BusColor): string | null {
  ensureRocketFleetSprites();
  return rocketDataUrls[color] ?? null;
}

export function createRocketBadgeTexture(color: BusColor): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 256;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;

  const apply = () => {
    if (!rocketCanvases) return;
    const src = rocketCanvases[color];
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    tex.needsUpdate = true;
  };

  if (ensureRocketFleetSprites(apply)) {
    apply();
  }
  return tex;
}

/**
 * Cleans a 4x2 VFX sprite sheet by cropping each cell inside its hairline grid borders,
 * optionally trimming top nozzle caps, and converting dark background luminance to crisp alpha.
 */
function buildCleanGridSheetCanvas(
  img: HTMLImageElement,
  cropTopFrac: number,
  cropBottomFrac: number,
  cropSideFrac: number,
  blackLow: number,
  blackHigh: number,
  brightBoost = 1.0
): HTMLCanvasElement {
  const cols = 4;
  const rows = 2;
  const cellOutW = 256;
  const cellOutH = 256;
  const out = document.createElement('canvas');
  out.width = cellOutW * cols;
  out.height = cellOutH * rows;
  const ctx = out.getContext('2d')!;
  ctx.clearRect(0, 0, out.width, out.height);

  const srcW = img.naturalWidth || 1376;
  const srcH = img.naturalHeight || 768;
  const cellW = srcW / cols;
  const cellH = srcH / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const sx = c * cellW + cellW * cropSideFrac;
      const sy = r * cellH + cellH * cropTopFrac;
      const sw = cellW * (1 - cropSideFrac * 2);
      const sh = cellH * (1 - cropTopFrac - cropBottomFrac);
      ctx.drawImage(img, sx, sy, sw, sh, c * cellOutW, r * cellOutH, cellOutW, cellOutH);
    }
  }

  const imgData = ctx.getImageData(0, 0, out.width, out.height);
  const d = imgData.data;
  const span = Math.max(1, blackHigh - blackLow);
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    if (maxC <= blackLow) {
      d[i + 3] = 0;
    } else if (maxC < blackHigh) {
      d[i + 3] = Math.round(((maxC - blackLow) / span) * 255);
    } else {
      d[i + 3] = 255;
    }
    if (brightBoost !== 1.0 && d[i + 3] > 0) {
      d[i] = Math.min(255, Math.round(r * brightBoost));
      d[i + 1] = Math.min(255, Math.round(g * brightBoost));
      d[i + 2] = Math.min(255, Math.round(b * brightBoost));
    }
  }
  ctx.putImageData(imgData, 0, 0);
  return out;
}

export function createFlameSpriteSheetTexture(): THREE.CanvasTexture {
  const placeholder = document.createElement('canvas');
  placeholder.width = 1024;
  placeholder.height = 512;
  const tex = new THREE.CanvasTexture(placeholder);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.repeat.set(0.25, 0.5);
  tex.offset.set(0, 0.5);

  const apply = (cleaned: HTMLCanvasElement) => {
    tex.image = cleaned;
    tex.needsUpdate = true;
  };

  if (flameBaseCanvas) {
    apply(flameBaseCanvas);
    return tex;
  }

  flameListeners.push(apply);
  if (!flameLoading) {
    flameLoading = true;
    const img = new Image();
    img.onload = () => {
      // Crop top 12% to cleanly remove nozzle ring & grid line, 4% on sides/bottom
      flameBaseCanvas = buildCleanGridSheetCanvas(img, 0.12, 0.04, 0.05, 20, 74, 1.12);
      const cbs = flameListeners;
      flameListeners = [];
      cbs.forEach((cb) => cb(flameBaseCanvas!));
    };
    img.src = rocketFlameSheetUrl;
  }
  return tex;
}

export function setGridSpriteFrame(tex: THREE.CanvasTexture, frameIndex: number, cols = 4, rows = 2) {
  const f = ((Math.floor(frameIndex) % (cols * rows)) + cols * rows) % (cols * rows);
  const col = f % cols;
  const row = Math.floor(f / cols);
  tex.repeat.set(1 / cols, 1 / rows);
  tex.offset.set(col / cols, (rows - 1 - row) / rows);
}

export function createSmokeSpriteSheetTexture(): THREE.CanvasTexture {
  const placeholder = document.createElement('canvas');
  placeholder.width = 1024;
  placeholder.height = 512;
  const tex = new THREE.CanvasTexture(placeholder);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.repeat.set(0.25, 0.5);
  tex.offset.set(0, 0.5);

  const apply = (cleaned: HTMLCanvasElement) => {
    tex.image = cleaned;
    tex.needsUpdate = true;
  };

  if (smokeBaseCanvas) {
    apply(smokeBaseCanvas);
    return tex;
  }

  smokeListeners.push(apply);
  if (!smokeLoading) {
    smokeLoading = true;
    const img = new Image();
    img.onload = () => {
      // Crop 4% inside each cell to eliminate white hairline grid borders completely
      smokeBaseCanvas = buildCleanGridSheetCanvas(img, 0.04, 0.04, 0.04, 18, 76, 1.0);
      const cbs = smokeListeners;
      smokeListeners = [];
      cbs.forEach((cb) => cb(smokeBaseCanvas!));
    };
    img.src = rocketSmokeSheetUrl;
  }
  return tex;
}
