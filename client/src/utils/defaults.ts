import type {
  Clip,
  Curves,
  CurvePoint,
  Grade,
  MediaAsset,
  MediaKind,
  ProjectMeta,
  Track,
  TrackKind,
  Transform,
} from '../types/project';

export const APP_NAME = 'OpenReel Studio';
export const APP_VERSION = '0.1.0';

/** Générateur d'identifiants courts, sans dépendance. */
export function uid(prefix = ''): string {
  const rnd = Math.random().toString(36).slice(2, 10);
  const t = Date.now().toString(36).slice(-6);
  return `${prefix}${prefix ? '_' : ''}${t}${rnd}`;
}

export const NEUTRAL_CURVE: CurvePoint[] = [
  [0, 0],
  [1, 1],
];

export function defaultCurves(): Curves {
  return {
    master: NEUTRAL_CURVE.map((p) => [...p] as CurvePoint),
    r: NEUTRAL_CURVE.map((p) => [...p] as CurvePoint),
    g: NEUTRAL_CURVE.map((p) => [...p] as CurvePoint),
    b: NEUTRAL_CURVE.map((p) => [...p] as CurvePoint),
  };
}

export function defaultGrade(): Grade {
  return {
    lift: [0, 0, 0],
    gamma: [1, 1, 1],
    gain: [1, 1, 1],
    saturation: 1,
    contrast: 1,
    temperature: 0,
    curves: defaultCurves(),
  };
}

export function defaultTransform(): Transform {
  return { x: 0, y: 0, scale: 1, rotation: 0 };
}

export function defaultMeta(): ProjectMeta {
  return {
    name: 'Projet sans titre',
    fps: 30,
    width: 1920,
    height: 1080,
    createdAt: Date.now(),
  };
}

export const CLIP_COLORS = [
  '#3b82f6', '#8b5cf6', '#ec4899', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#06b6d4',
];

export function mediaKindFromFile(name: string, mime = ''): MediaKind | null {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (['mp4', 'mov', 'webm', 'mkv', 'm4v', 'avi', 'ogv'].includes(ext) || mime.startsWith('video/')) return 'video';
  if (['mp3', 'wav', 'aac', 'm4a', 'flac', 'ogg', 'opus'].includes(ext) || mime.startsWith('audio/')) return 'audio';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'].includes(ext) || mime.startsWith('image/')) return 'image';
  return null;
}

export function clipColorFor(index: number): string {
  return CLIP_COLORS[((index % CLIP_COLORS.length) + CLIP_COLORS.length) % CLIP_COLORS.length];
}

export function createTrack(kind: TrackKind, index: number): Track {
  return {
    id: uid('trk'),
    name: kind === 'video' ? `Vidéo ${index}` : `Audio ${index}`,
    kind,
    muted: false,
    hidden: false,
    locked: false,
    volume: 1,
    pan: 0,
    eq: { low: 0, mid: 0, high: 0 },
    clips: [],
  };
}

export function createClip(params: {
  media: MediaAsset;
  start: number;
  inPoint?: number;
  duration?: number;
  colorIndex?: number;
  trackKind: TrackKind;
}): Clip {
  const { media, start, inPoint = 0, colorIndex = 0, trackKind } = params;
  const maxDuration = media.kind === 'image' ? 3600 : Math.max(0.05, media.duration - inPoint);
  const wanted = params.duration ?? (media.kind === 'image' ? 5 : maxDuration);
  const duration = Math.max(0.05, Math.min(wanted, maxDuration));
  return {
    id: uid('clip'),
    mediaId: media.id,
    mediaName: media.name,
    kind: media.kind,
    start,
    duration,
    inPoint: media.kind === 'image' ? 0 : inPoint,
    speed: 1,
    opacity: 1,
    transform: defaultTransform(),
    grade: defaultGrade(),
    volume: media.kind === 'audio' || media.hasAudio ? 1 : 0,
    pan: 0,
    fadeIn: 0,
    fadeOut: 0,
    transitionIn: null,
    transitionOut: null,
    keyframes: [],
    label: '',
    color: clipColorFor(colorIndex),
  };
}
