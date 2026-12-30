/**
 * Export final (page Deliver).
 * ----------------------------
 * 1. Rendu temps réel : le canvas WebGL (captureStream) et le flux audio
 *    master (MediaStreamAudioDestinationNode) sont enregistrés par
 *    MediaRecorder → WebM (VP9/VP8 + Opus).
 * 2. Réencodage dans le navigateur via ffmpeg.wasm (cœur single-thread,
 *    chargé depuis unpkg) → MP4 H.264/AAC si le navigateur ne sait pas déjà
 *    produire du MP4, ou WebM propre.
 *
 * Aucun fichier ne quitte la machine : tout le rendu est local.
 */
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';

export interface RecordOptions {
  canvas: HTMLCanvasElement;
  audioStream: MediaStream | null;
  duration: number; // secondes
  fps: number;
  videoBitsPerSecond?: number;
  audioBitsPerSecond?: number;
  /** Appelé régulièrement avec le temps enregistré courant. */
  onProgress?: (elapsed: number, total: number) => void;
  /** Signal d'annulation (bouton Arrêter). */
  shouldStop?: () => boolean;
}

function pickMimeType(): string {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c)) return c;
  }
  return '';
}

export interface RecordResult {
  blob: Blob;
  mimeType: string;
  durationMs: number;
}

/**
 * Enregistre la lecture en cours (le transport doit déjà tourner via
 * audioEngine.play(snapshot, 0)).
 */
export function recordTimeline(options: RecordOptions): Promise<RecordResult> {
  const { canvas, audioStream, duration, fps } = options;
  return new Promise((resolve, reject) => {
    if (typeof MediaRecorder === 'undefined') {
      reject(new Error('MediaRecorder indisponible dans ce navigateur.'));
      return;
    }
    const mimeType = pickMimeType();
    const stream = canvas.captureStream(Math.max(1, Math.round(fps)));
    if (audioStream) {
      for (const track of audioStream.getAudioTracks()) stream.addTrack(track);
    }
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, {
        mimeType: mimeType || undefined,
        videoBitsPerSecond: options.videoBitsPerSecond ?? 8_000_000,
        audioBitsPerSecond: options.audioBitsPerSecond ?? 192_000,
      });
    } catch (err) {
      reject(new Error(`MediaRecorder refusé : ${(err as Error).message}`));
      return;
    }

    const chunks: Blob[] = [];
    const started = performance.now();
    let finished = false;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onerror = (ev) => {
      if (finished) return;
      finished = true;
      reject(new Error(`Erreur d’enregistrement : ${(ev as unknown as { error?: Error })?.error?.message || 'inconnue'}`));
    };
    recorder.onstop = () => {
      if (finished) return;
      finished = true;
      for (const track of stream.getTracks()) {
        if (track.kind === 'video') track.stop();
      }
      const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
      resolve({ blob, mimeType: mimeType || 'video/webm', durationMs: performance.now() - started });
    };

    recorder.start(250);
    const totalMs = Math.max(100, duration * 1000);

    const poll = () => {
      if (finished) return;
      const elapsed = performance.now() - started;
      options.onProgress?.(Math.min(elapsed, totalMs) / 1000, duration);
      const stopRequested = options.shouldStop ? options.shouldStop() : false;
      if (elapsed >= totalMs + 120 || stopRequested) {
        if (recorder.state !== 'inactive') recorder.stop();
        return;
      }
      requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
  });
}

/* ------------------------------------------------------------------ */
/* ffmpeg.wasm                                                         */
/* ------------------------------------------------------------------ */

export const FFMPEG_CORE_VERSION = '0.12.10';
export const FFMPEG_CORE_BASE = `https://unpkg.com/@ffmpeg/core@${FFMPEG_CORE_VERSION}/dist/umd`;

let ffmpegSingleton: FFmpeg | null = null;
let ffmpegLoadPromise: Promise<FFmpeg> | null = null;

export type LogHandler = (line: string) => void;

/** Charge ffmpeg.wasm une seule fois (cœur single-thread, sans SharedArrayBuffer). */
export async function loadFFmpeg(onLog?: LogHandler): Promise<FFmpeg> {
  if (ffmpegSingleton) return ffmpegSingleton;
  if (ffmpegLoadPromise) return ffmpegLoadPromise;
  ffmpegLoadPromise = (async () => {
    const ffmpeg = new FFmpeg();
    if (onLog) ffmpeg.on('log', (ev: { message: string }) => onLog(ev.message));
    await ffmpeg.load({
      coreURL: `${FFMPEG_CORE_BASE}/ffmpeg-core.js`,
      wasmURL: `${FFMPEG_CORE_BASE}/ffmpeg-core.wasm`,
    });
    ffmpegSingleton = ffmpeg;
    return ffmpeg;
  })();
  try {
    return await ffmpegLoadPromise;
  } catch (err) {
    ffmpegLoadPromise = null;
    throw new Error(`Chargement de ffmpeg.wasm impossible (CDN inaccessible ?) : ${(err as Error).message}`);
  }
}

export interface TranscodeOptions {
  onLog?: LogHandler;
  onProgress?: (ratio: number) => void;
  /** Qualité H.264 : 0..51, plus bas = meilleur (23 par défaut). */
  crf?: number;
}

/** Convertit un WebM en MP4 H.264/AAC directement dans le navigateur. */
export async function transcodeToMp4(input: Blob, options: TranscodeOptions = {}): Promise<Blob> {
  const ffmpeg = await loadFFmpeg(options.onLog);
  const inputName = 'openreel_input.webm';
  const outputName = 'openreel_output.mp4';
  ffmpeg.on('progress', (ev: { progress: number }) => options.onProgress?.(Math.max(0, Math.min(1, ev.progress))));
  const data = await fetchFile(input);
  await ffmpeg.writeFile(inputName, data);
  const crf = String(options.crf ?? 23);
  await ffmpeg.exec([
    '-i', inputName,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', crf,
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '160k',
    '-movflags', '+faststart',
    outputName,
  ]);
  const out = await ffmpeg.readFile(outputName);
  const bytes = out as Uint8Array;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  try { await ffmpeg.deleteFile(inputName); } catch { /* ignore */ }
  try { await ffmpeg.deleteFile(outputName); } catch { /* ignore */ }
  return new Blob([copy.buffer], { type: 'video/mp4' });
}

/** Remux WebM → WebM audio+vidéo propre (sans réencodage) pour alléger/fiabiliser. */
export async function remuxWebm(input: Blob, options: TranscodeOptions = {}): Promise<Blob> {
  const ffmpeg = await loadFFmpeg(options.onLog);
  const inputName = 'openreel_in.webm';
  const outputName = 'openreel_out.webm';
  ffmpeg.on('progress', (ev: { progress: number }) => options.onProgress?.(Math.max(0, Math.min(1, ev.progress))));
  await ffmpeg.writeFile(inputName, await fetchFile(input));
  await ffmpeg.exec(['-i', inputName, '-c', 'copy', outputName]);
  const out = (await ffmpeg.readFile(outputName)) as Uint8Array;
  const copy = new Uint8Array(out.byteLength);
  copy.set(out);
  try { await ffmpeg.deleteFile(inputName); } catch { /* ignore */ }
  try { await ffmpeg.deleteFile(outputName); } catch { /* ignore */ }
  return new Blob([copy.buffer], { type: 'video/webm' });
}

/** Vérifie si le navigateur sait enregistrer directement du MP4 (Chrome récent). */
export function canRecordMp4Directly(): boolean {
  return typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.42E01E,mp4a.40.2');
}
