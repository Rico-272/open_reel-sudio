/** Formatage temps / timecode pour l'interface. */

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function round(v: number, decimals = 3): number {
  const p = 10 ** decimals;
  return Math.round(v * p) / p;
}

/** Timecode HH:MM:SS:FF (ou MM:SS:FF si moins d'une heure). */
export function formatTimecode(seconds: number, fps = 30, forceHours = false): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalFrames = Math.round(safe * fps);
  const f = totalFrames % fps;
  const totalSec = Math.floor(totalFrames / fps);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 || forceHours ? `${pad(h)}:${pad(m)}:${pad(s)}:${pad(f)}` : `${pad(m)}:${pad(s)}:${pad(f)}`;
}

/** Durée lisible : 1:02, 1:02:03, 0:07. */
export function formatDuration(seconds: number): string {
  const safe = Math.max(0, seconds);
  const total = Math.round(safe);
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 o';
  const units = ['o', 'Ko', 'Mo', 'Go', 'To'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/** Extrait l'extension (sans le point, en minuscules). */
export function extname(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

/** Nom de fichier sans extension. */
export function basename(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

/** Couleur stable à partir d'une chaîne (avatars). */
export function colorFromString(input: string): string {
  let hash = 0;
  for (let i = 0; i < input.length; i++) hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  return `hsl(${hue} 70% 55%)`;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function downloadText(text: string, filename: string, mime = 'text/plain;charset=utf-8'): void {
  downloadBlob(new Blob([text], { type: mime }), filename);
}

export function sanitizeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim() || 'projet';
}

/** Interpolation entre images clés triées. */
export function interpolateKeyframes(
  kfs: Array<{ time: number; value: number; easing?: string }>,
  t: number,
  fallback: number,
): number {
  if (!kfs.length) return fallback;
  const sorted = [...kfs].sort((a, b) => a.time - b.time);
  if (t <= sorted[0].time) return sorted[0].value;
  if (t >= sorted[sorted.length - 1].time) return sorted[sorted.length - 1].value;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (t >= a.time && t <= b.time) {
      if (a.easing === 'hold') return a.value;
      let u = (t - a.time) / Math.max(1e-9, b.time - a.time);
      if (a.easing === 'easeInOut') u = u * u * (3 - 2 * u);
      return a.value + (b.value - a.value) * u;
    }
  }
  return sorted[sorted.length - 1].value;
}
