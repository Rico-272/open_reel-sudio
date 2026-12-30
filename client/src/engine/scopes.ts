/**
 * Oscilloscopes temps réel de la page Color (waveform et parade RVB).
 * Ils lisent les pixels du canvas de rendu WebGL (preserveDrawingBuffer=true)
 * et les redessinent en 2D sur des canvas dédiés, à ~24 i/s.
 */

const SAMPLE_W = 256;
const SAMPLE_H = 144;

function sampleCanvas(source: HTMLCanvasElement): ImageData | null {
  try {
    const tmp = document.createElement('canvas');
    tmp.width = SAMPLE_W;
    tmp.height = SAMPLE_H;
    const ctx = tmp.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, SAMPLE_W, SAMPLE_H);
    return ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H);
  } catch {
    return null;
  }
}

function clearScope(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = 'rgba(8, 10, 14, 0.9)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return ctx;
}

function plotHistogram(
  ctx: CanvasRenderingContext2D,
  bins: Uint32Array,
  x0: number,
  w: number,
  y: number,
  h: number,
  color: string,
  maxCount: number,
): void {
  const image = ctx.getImageData(x0, y, w, h);
  const data = image.data;
  const logMax = Math.log1p(maxCount);
  for (let x = 0; x < w; x++) {
    for (let v = 0; v < 256; v++) {
      const count = bins[x * 256 + v];
      if (!count) continue;
      const intensity = Math.min(1, Math.log1p(count) / logMax);
      const py = h - 1 - Math.floor((v / 255) * (h - 1));
      const idx = (py * w + x) * 4;
      data[idx] = Math.min(255, data[idx] + intensity * parseInt(color.slice(1, 3), 16));
      data[idx + 1] = Math.min(255, data[idx + 1] + intensity * parseInt(color.slice(3, 5), 16));
      data[idx + 2] = Math.min(255, data[idx + 2] + intensity * parseInt(color.slice(5, 7), 16));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(image, x0, y);
}

/** Waveform : luminance (Y) de toute l'image, intensité logarithmique. */
export function drawWaveform(canvas: HTMLCanvasElement, source: HTMLCanvasElement): void {
  const ctx = clearScope(canvas);
  if (!ctx) return;
  const img = sampleCanvas(source);
  if (!img) return;
  const w = canvas.width;
  const h = canvas.height;
  const bins = new Uint32Array(w * 256);
  let maxCount = 1;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE_W; x++) {
      const i = (y * SAMPLE_W + x) * 4;
      const luma = Math.round(0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]);
      const bx = Math.min(w - 1, Math.floor((x / SAMPLE_W) * w));
      const idx = bx * 256 + Math.min(255, Math.max(0, luma));
      bins[idx]++;
      if (bins[idx] > maxCount) maxCount = bins[idx];
    }
  }
  plotHistogram(ctx, bins, 0, w, 0, h, '#7ef0a2', maxCount);
  // Repères IRE discrets.
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  for (const frac of [0.25, 0.5, 0.75]) {
    const y = Math.round(h * (1 - frac));
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
}

/** Parade RVB : trois waveforms côte à côte (R, G, B). */
export function drawParade(canvas: HTMLCanvasElement, source: HTMLCanvasElement): void {
  const ctx = clearScope(canvas);
  if (!ctx) return;
  const img = sampleCanvas(source);
  if (!img) return;
  const w = canvas.width;
  const h = canvas.height;
  const gap = Math.max(2, Math.round(w * 0.012));
  const panelW = Math.floor((w - gap * 2) / 3);
  const colors: Array<[string, number]> = [
    ['#ff5c5c', 0],
    ['#5cff8a', 1],
    ['#5c9dff', 2],
  ];
  for (let c = 0; c < 3; c++) {
    const bins = new Uint32Array(panelW * 256);
    let maxCount = 1;
    const [color, channel] = colors[c];
    for (let y = 0; y < SAMPLE_H; y++) {
      for (let x = 0; x < SAMPLE_W; x++) {
        const i = (y * SAMPLE_W + x) * 4 + channel;
        const value = img.data[i];
        const bx = Math.min(panelW - 1, Math.floor((x / SAMPLE_W) * panelW));
        const idx = bx * 256 + value;
        bins[idx]++;
        if (bins[idx] > maxCount) maxCount = bins[idx];
      }
    }
    plotHistogram(ctx, bins, c * (panelW + gap), panelW, 0, h, color, maxCount);
  }
}
