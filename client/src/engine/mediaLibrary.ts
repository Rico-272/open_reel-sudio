/**
 * Bibliothèque locale des rushs (page Media).
 * -------------------------------------------
 * Aucun octet vidéo ne monte sur un serveur : les fichiers restent sur le
 * disque du monteur (File System Access API / <input type=file> / glisser-déposer).
 * On ne crée que des URL blob locales et des entrées de métadonnées.
 *
 * En session, chaque monteur ouvre SA copie locale des rushs : le document
 * Yjs ne référence que le NOM de fichier (mediaName) ; cette bibliothèque
 * fait la correspondance nom → fichier local.
 */
import type { MediaAsset, MediaKind } from '../types/project';
import { mediaKindFromFile, uid } from '../utils/defaults';
import { formatDuration } from '../utils/format';

export interface LocalEntry {
  key: string; // nom minuscule
  name: string;
  file: File;
  url: string;
  kind: MediaKind;
  asset: MediaAsset;
  videoEl?: HTMLVideoElement;
  audioEl?: HTMLAudioElement;
  imageEl?: HTMLImageElement;
}

const entries = new Map<string, LocalEntry>();

export function keyOf(name: string): string {
  return name.trim().toLowerCase();
}

export function hasLocalFile(name: string): boolean {
  return entries.has(keyOf(name));
}

export function getLocalEntry(name: string): LocalEntry | undefined {
  return entries.get(keyOf(name));
}

export function listLocalEntries(): LocalEntry[] {
  return Array.from(entries.values());
}

export function missingMediaNames(media: MediaAsset[]): string[] {
  return media.filter((m) => !entries.has(keyOf(m.name))).map((m) => m.name);
}

/* ------------------------------------------------------------------ */
/* Analyse des métadonnées                                             */
/* ------------------------------------------------------------------ */

interface ProbeResult {
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

function detectVideoHasAudio(v: HTMLVideoElement): boolean {
  const anyV = v as unknown as {
    mozHasAudio?: boolean;
    webkitAudioDecodedByteCount?: number;
    audioTracks?: { length: number };
  };
  if (typeof anyV.mozHasAudio === 'boolean') return anyV.mozHasAudio;
  if (Array.isArray(anyV.audioTracks) || (anyV.audioTracks && typeof anyV.audioTracks.length === 'number')) {
    return anyV.audioTracks.length > 0;
  }
  return true; // valeur par défaut prudente : le mixeur pourra couper si silencieux
}

function probeVideo(url: string): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.src = url;
    let settled = false;
    const finish = (r: ProbeResult) => {
      if (settled) return;
      settled = true;
      v.removeAttribute('src');
      try { v.load(); } catch { /* ignore */ }
      resolve(r);
    };
    v.onloadedmetadata = () => {
      finish({
        duration: Number.isFinite(v.duration) ? v.duration : 0,
        width: v.videoWidth || 0,
        height: v.videoHeight || 0,
        hasAudio: detectVideoHasAudio(v),
      });
    };
    v.onerror = () => finish({ duration: 0, width: 0, height: 0, hasAudio: false });
    setTimeout(() => finish({ duration: Number.isFinite(v.duration) ? v.duration : 0, width: v.videoWidth || 0, height: v.videoHeight || 0, hasAudio: true }), 8000);
  });
}

function probeAudio(url: string): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const a = document.createElement('audio');
    a.preload = 'metadata';
    a.src = url;
    let settled = false;
    const finish = (r: ProbeResult) => {
      if (settled) return;
      settled = true;
      a.removeAttribute('src');
      resolve(r);
    };
    a.onloadedmetadata = () => finish({ duration: Number.isFinite(a.duration) ? a.duration : 0, width: 0, height: 0, hasAudio: true });
    a.onerror = () => finish({ duration: 0, width: 0, height: 0, hasAudio: true });
    setTimeout(() => finish({ duration: Number.isFinite(a.duration) ? a.duration : 0, width: 0, height: 0, hasAudio: true }), 8000);
  });
}

function probeImage(url: string): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ duration: 0, width: img.naturalWidth, height: img.naturalHeight, hasAudio: false });
    img.onerror = () => resolve({ duration: 0, width: 0, height: 0, hasAudio: false });
    img.src = url;
  });
}

/* ------------------------------------------------------------------ */
/* Enregistrement                                                      */
/* ------------------------------------------------------------------ */

export interface RegisterResult {
  asset: MediaAsset;
  entry: LocalEntry;
}

/** Enregistre un fichier local et renvoie son entrée + métadonnées de projet. */
export async function registerLocalFile(file: File): Promise<RegisterResult | null> {
  const kind = mediaKindFromFile(file.name, file.type);
  if (!kind) return null;
  const key = keyOf(file.name);
  const existing = entries.get(key);
  if (existing) return { asset: existing.asset, entry: existing };

  const url = URL.createObjectURL(file);
  const probe =
    kind === 'video' ? await probeVideo(url) : kind === 'audio' ? await probeAudio(url) : await probeImage(url);

  const asset: MediaAsset = {
    id: uid('med'),
    name: file.name,
    kind,
    duration: kind === 'image' ? 0 : probe.duration,
    width: probe.width,
    height: probe.height,
    hasAudio: kind === 'audio' ? true : kind === 'video' ? probe.hasAudio : false,
    addedAt: Date.now(),
  };
  const entry: LocalEntry = { key, name: file.name, file, url, kind, asset };
  entries.set(key, entry);
  return { asset, entry };
}

/** Enregistre plusieurs fichiers ; renvoie les médias créés. */
export async function registerLocalFiles(files: File[]): Promise<MediaAsset[]> {
  const out: MediaAsset[] = [];
  for (const file of files) {
    try {
      const res = await registerLocalFile(file);
      if (res) out.push(res.asset);
    } catch (err) {
      console.warn('[mediaLibrary] fichier ignoré', file.name, err);
    }
  }
  return out;
}

export function unregisterLocalFile(name: string): void {
  const key = keyOf(name);
  const entry = entries.get(key);
  if (!entry) return;
  try { URL.revokeObjectURL(entry.url); } catch { /* ignore */ }
  entries.delete(key);
}

/** Libellé court d'un média pour l'UI. */
export function describeAsset(a: MediaAsset): string {
  const dur = a.kind === 'image' ? 'image' : formatDuration(a.duration);
  const dims = a.width && a.height ? `${a.width}×${a.height}` : '';
  return [dur, dims, a.kind === 'audio' ? 'audio' : a.kind].filter(Boolean).join(' · ');
}

/* ------------------------------------------------------------------ */
/* Éléments médias réutilisables (lecture + texture WebGL)             */
/* ------------------------------------------------------------------ */

/**
 * Renvoie (et crée au besoin) l'élément HTML associé au média local :
 *   - vidéo → <video> (image + son via WebAudio) ;
 *   - audio → <audio> ;
 *   - image → <img>.
 * L'élément est unique par nom de fichier et réutilisé par le moteur de
 * lecture, le rendu WebGL et le mixeur.
 */
export function getOrCreateVideoElement(name: string): HTMLVideoElement | null {
  const entry = entries.get(keyOf(name));
  if (!entry || entry.kind !== 'video') return null;
  if (!entry.videoEl) {
    const v = document.createElement('video');
    v.src = entry.url;
    v.preload = 'auto';
    v.playsInline = true;
    v.crossOrigin = 'anonymous';
    v.muted = false;
    v.style.display = 'none';
    entry.videoEl = v;
  }
  return entry.videoEl;
}

export function getOrCreateAudioElement(name: string): HTMLAudioElement | null {
  const entry = entries.get(keyOf(name));
  if (!entry || entry.kind !== 'audio') return null;
  if (!entry.audioEl) {
    const a = document.createElement('audio');
    a.src = entry.url;
    a.preload = 'auto';
    a.crossOrigin = 'anonymous';
    a.style.display = 'none';
    entry.audioEl = a;
  }
  return entry.audioEl;
}

export function getOrCreateImageElement(name: string): HTMLImageElement | null {
  const entry = entries.get(keyOf(name));
  if (!entry || entry.kind !== 'image') return null;
  if (!entry.imageEl) {
    const img = new Image();
    img.src = entry.url;
    entry.imageEl = img;
  }
  return entry.imageEl;
}

/** Élément média « source » d'un clip selon son type de média (pour le WebAudio). */
export function getMediaElementForAudio(name: string, kind: MediaKind): HTMLMediaElement | null {
  if (kind === 'audio') return getOrCreateAudioElement(name);
  if (kind === 'video') return getOrCreateVideoElement(name);
  return null;
}
