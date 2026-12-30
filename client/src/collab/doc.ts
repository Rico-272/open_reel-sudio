/**
 * Document collaboratif Yjs d'OpenReel Studio.
 * --------------------------------------------
 * Structure :
 *   doc.getMap('meta')          → name, fps, width, height, createdAt
 *   doc.getArray('media')       → Y.Map<MediaAsset>  (métadonnées seulement, aucun octet média)
 *   doc.getArray('tracks')      → Y.Map<Track> dont le champ `clips` est un Y.Array<Y.Map<Clip>>
 *
 * Toutes les mutations passent par les fonctions de ce module, dans une
 * transaction Yjs. En session, ces transactions sont diffusées par WebSocket
 * (serveur Render) et fusionnées automatiquement par le CRDT.
 */
import * as Y from 'yjs';
import type {
  Clip,
  EqSettings,
  Grade,
  Keyframe,
  MediaAsset,
  MediaKind,
  ProjectMeta,
  ProjectSnapshot,
  Track,
  TrackKind,
} from '../types/project';
import { createClip, createTrack, defaultGrade, defaultMeta, uid } from '../utils/defaults';

/** Origine des transactions locales (sert à l'UndoManager et à distinguer le distant). */
export const LOCAL_ORIGIN = 'openreel-local';

export type YClipMap = Y.Map<unknown>;
export type YTrackMap = Y.Map<unknown>;
export type YClipsArray = Y.Array<YClipMap>;

/* ================================================================== */
/* Création / amorçage                                                 */
/* ================================================================== */

export function createProjectDoc(): Y.Doc {
  return new Y.Doc();
}

function clipToYMap(clip: Clip): YClipMap {
  const m = new Y.Map<unknown>();
  const record = clip as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) m.set(key, record[key]);
  return m;
}

function trackToYMap(track: Track): YTrackMap {
  const m = new Y.Map<unknown>();
  m.set('id', track.id);
  m.set('name', track.name);
  m.set('kind', track.kind);
  m.set('muted', track.muted);
  m.set('hidden', track.hidden);
  m.set('locked', track.locked);
  m.set('volume', track.volume);
  m.set('pan', track.pan);
  m.set('eq', { ...track.eq });
  const clips = new Y.Array<YClipMap>();
  clips.push(track.clips.map(clipToYMap));
  m.set('clips', clips);
  return m;
}

function mediaToYMap(asset: MediaAsset): Y.Map<unknown> {
  const m = new Y.Map<unknown>();
  const record = asset as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) m.set(key, record[key]);
  return m;
}

/** Crée les pistes par défaut (V1 + A1) si le document est vide. */
export function seedDocIfEmpty(doc: Y.Doc): boolean {
  const meta = doc.getMap('meta');
  const tracks = doc.getArray<YTrackMap>('tracks');
  if (meta.size > 0 || tracks.length > 0) return false;
  doc.transact(() => {
    const m = defaultMeta();
    for (const key of Object.keys(m) as Array<keyof ProjectMeta>) meta.set(key, m[key]);
    tracks.push([trackToYMap(createTrack('video', 1)), trackToYMap(createTrack('audio', 1))]);
  }, LOCAL_ORIGIN);
  return true;
}

/* ================================================================== */
/* Lecture → snapshot immuable pour React                              */
/* ================================================================== */

export function mapToClip(m: YClipMap): Clip {
  const raw = m.toJSON() as Partial<Clip>;
  return {
    id: String(raw.id ?? ''),
    mediaId: String(raw.mediaId ?? ''),
    mediaName: String(raw.mediaName ?? ''),
    kind: (raw.kind as MediaKind) ?? 'video',
    start: Number(raw.start ?? 0),
    duration: Number(raw.duration ?? 0),
    inPoint: Number(raw.inPoint ?? 0),
    speed: Number(raw.speed ?? 1) || 1,
    opacity: Number(raw.opacity ?? 1),
    transform: raw.transform ?? { x: 0, y: 0, scale: 1, rotation: 0 },
    grade: normalizeGrade(raw.grade),
    volume: Number(raw.volume ?? 1),
    pan: Number(raw.pan ?? 0),
    fadeIn: Number(raw.fadeIn ?? 0),
    fadeOut: Number(raw.fadeOut ?? 0),
    transitionIn: raw.transitionIn ?? null,
    transitionOut: raw.transitionOut ?? null,
    keyframes: Array.isArray(raw.keyframes) ? raw.keyframes : [],
    label: String(raw.label ?? ''),
    color: String(raw.color ?? '#3b82f6'),
  };
}

export function normalizeGrade(input: Partial<Grade> | undefined): Grade {
  const base = defaultGrade();
  if (!input) return base;
  return {
    lift: (input.lift as Grade['lift']) ?? base.lift,
    gamma: (input.gamma as Grade['gamma']) ?? base.gamma,
    gain: (input.gain as Grade['gain']) ?? base.gain,
    saturation: input.saturation ?? base.saturation,
    contrast: input.contrast ?? base.contrast,
    temperature: input.temperature ?? base.temperature,
    curves: {
      master: input.curves?.master ?? base.curves.master,
      r: input.curves?.r ?? base.curves.r,
      g: input.curves?.g ?? base.curves.g,
      b: input.curves?.b ?? base.curves.b,
    },
  };
}

export function mapToTrack(m: YTrackMap): Track {
  const clipsArr = m.get('clips') as YClipsArray | undefined;
  const clips = clipsArr ? clipsArr.toArray().map(mapToClip).sort((a, b) => a.start - b.start) : [];
  const eq = (m.get('eq') as EqSettings | undefined) ?? { low: 0, mid: 0, high: 0 };
  return {
    id: String(m.get('id') ?? ''),
    name: String(m.get('name') ?? 'Piste'),
    kind: (m.get('kind') as TrackKind) ?? 'video',
    muted: Boolean(m.get('muted')),
    hidden: Boolean(m.get('hidden')),
    locked: Boolean(m.get('locked')),
    volume: Number(m.get('volume') ?? 1),
    pan: Number(m.get('pan') ?? 0),
    eq: { low: Number(eq.low ?? 0), mid: Number(eq.mid ?? 0), high: Number(eq.high ?? 0) },
    clips,
  };
}

export function readSnapshot(doc: Y.Doc): ProjectSnapshot {
  const metaMap = doc.getMap('meta');
  const base = defaultMeta();
  const meta: ProjectMeta = {
    name: String(metaMap.get('name') ?? base.name),
    fps: Number(metaMap.get('fps') ?? base.fps) || base.fps,
    width: Number(metaMap.get('width') ?? base.width) || base.width,
    height: Number(metaMap.get('height') ?? base.height) || base.height,
    createdAt: Number(metaMap.get('createdAt') ?? base.createdAt),
  };
  const mediaArr = doc.getArray<Y.Map<unknown>>('media');
  const media: MediaAsset[] = mediaArr.toArray().map((m) => {
    const raw = m.toJSON() as Partial<MediaAsset>;
    return {
      id: String(raw.id ?? ''),
      name: String(raw.name ?? ''),
      kind: (raw.kind as MediaKind) ?? 'video',
      duration: Number(raw.duration ?? 0),
      width: Number(raw.width ?? 0),
      height: Number(raw.height ?? 0),
      hasAudio: raw.hasAudio !== false,
      addedAt: Number(raw.addedAt ?? 0),
    };
  });
  const tracksArr = doc.getArray<YTrackMap>('tracks');
  const tracks = tracksArr.toArray().map(mapToTrack);
  return { meta, media, tracks };
}

/** Durée totale de la timeline (fin du dernier clip). */
export function snapshotDuration(snap: ProjectSnapshot): number {
  let end = 0;
  for (const t of snap.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.duration);
  return end;
}

/** Recherche un clip par id avec son emplacement Yjs. */
export function locateClip(
  doc: Y.Doc,
  clipId: string,
): { trackMap: YTrackMap; clips: YClipsArray; trackIndex: number; clipIndex: number; clipMap: YClipMap } | null {
  const tracks = doc.getArray<YTrackMap>('tracks');
  const trackArr = tracks.toArray();
  for (let ti = 0; ti < trackArr.length; ti++) {
    const trackMap = trackArr[ti];
    const clips = trackMap.get('clips') as YClipsArray;
    const clipArr = clips.toArray();
    for (let ci = 0; ci < clipArr.length; ci++) {
      if (clipArr[ci].get('id') === clipId) return { trackMap, clips, trackIndex: ti, clipIndex: ci, clipMap: clipArr[ci] };
    }
  }
  return null;
}

export function findTrackMap(doc: Y.Doc, trackId: string): { trackMap: YTrackMap; index: number } | null {
  const arr = doc.getArray<YTrackMap>('tracks').toArray();
  for (let i = 0; i < arr.length; i++) if (arr[i].get('id') === trackId) return { trackMap: arr[i], index: i };
  return null;
}

export function countTracksOfKind(doc: Y.Doc, kind: TrackKind): number {
  return doc.getArray<YTrackMap>('tracks').toArray().filter((t) => t.get('kind') === kind).length;
}

/** Remplace intégralement le contenu du document par un snapshot (import, reset). */
export function replaceProject(doc: Y.Doc, snapshot: ProjectSnapshot, origin: unknown = LOCAL_ORIGIN): void {
  doc.transact(() => {
    const meta = doc.getMap('meta');
    for (const key of Array.from(meta.keys())) meta.delete(key);
    for (const key of Object.keys(snapshot.meta) as Array<keyof ProjectMeta>) meta.set(key, snapshot.meta[key]);

    const mediaArr = doc.getArray<Y.Map<unknown>>('media');
    if (mediaArr.length > 0) mediaArr.delete(0, mediaArr.length);
    mediaArr.push(snapshot.media.map(mediaToYMap));

    const tracksArr = doc.getArray<YTrackMap>('tracks');
    if (tracksArr.length > 0) tracksArr.delete(0, tracksArr.length);
    tracksArr.push(snapshot.tracks.map(trackToYMap));
  }, origin);
}

/* ================================================================== */
/* Mutations : méta et médias                                          */
/* ================================================================== */

export function setMeta(doc: Y.Doc, patch: Partial<ProjectMeta>): void {
  doc.transact(() => {
    const meta = doc.getMap('meta');
    for (const key of Object.keys(patch) as Array<keyof ProjectMeta>) {
      if (patch[key] !== undefined) meta.set(key, patch[key]);
    }
  }, LOCAL_ORIGIN);
}

export function addMediaAssets(doc: Y.Doc, assets: MediaAsset[]): void {
  if (!assets.length) return;
  doc.transact(() => {
    const mediaArr = doc.getArray<Y.Map<unknown>>('media');
    mediaArr.push(assets.map(mediaToYMap));
  }, LOCAL_ORIGIN);
}

export function removeMediaAsset(doc: Y.Doc, mediaId: string): void {
  doc.transact(() => {
    const mediaArr = doc.getArray<Y.Map<unknown>>('media');
    const idx = mediaArr.toArray().findIndex((m) => m.get('id') === mediaId);
    if (idx >= 0) mediaArr.delete(idx, 1);
  }, LOCAL_ORIGIN);
}

/* ================================================================== */
/* Mutations : pistes                                                  */
/* ================================================================== */

export function addTrack(doc: Y.Doc, kind: TrackKind): string {
  const track = createTrack(kind, countTracksOfKind(doc, kind) + 1);
  doc.transact(() => {
    const arr = doc.getArray<YTrackMap>('tracks');
    // Les pistes vidéo restent en tête, les pistes audio en queue.
    if (kind === 'video') {
      const firstAudio = arr.toArray().findIndex((t) => t.get('kind') === 'audio');
      if (firstAudio >= 0) arr.insert(firstAudio, [trackToYMap(track)]);
      else arr.push([trackToYMap(track)]);
    } else {
      arr.push([trackToYMap(track)]);
    }
  }, LOCAL_ORIGIN);
  return track.id;
}

export function removeTrack(doc: Y.Doc, trackId: string): void {
  doc.transact(() => {
    const arr = doc.getArray<YTrackMap>('tracks');
    const idx = arr.toArray().findIndex((t) => t.get('id') === trackId);
    if (idx >= 0) arr.delete(idx, 1);
  }, LOCAL_ORIGIN);
}

export function updateTrack(
  doc: Y.Doc,
  trackId: string,
  patch: Partial<Pick<Track, 'name' | 'muted' | 'hidden' | 'locked' | 'volume' | 'pan' | 'eq'>>,
): void {
  const found = findTrackMap(doc, trackId);
  if (!found) return;
  doc.transact(() => {
    for (const key of Object.keys(patch)) {
      if (key === 'eq') found.trackMap.set('eq', { ...(found.trackMap.get('eq') as EqSettings), ...patch.eq });
      else if (patch[key as keyof typeof patch] !== undefined) found.trackMap.set(key, patch[key as keyof typeof patch]);
    }
  }, LOCAL_ORIGIN);
}

/* ================================================================== */
/* Mutations : clips                                                   */
/* ================================================================== */

export function appendClip(doc: Y.Doc, trackId: string, clip: Clip): void {
  const found = findTrackMap(doc, trackId);
  if (!found) return;
  doc.transact(() => {
    const clips = found.trackMap.get('clips') as YClipsArray;
    clips.push([clipToYMap(clip)]);
  }, LOCAL_ORIGIN);
}

/** Ajoute un clip à la fin d'une piste (ou à un début donné), en créant un clip depuis un média. */
export function addClipFromMedia(
  doc: Y.Doc,
  params: { trackId: string; media: MediaAsset; start: number; duration?: number },
): string | null {
  const found = findTrackMap(doc, params.trackId);
  if (!found) return null;
  const kind = (found.trackMap.get('kind') as TrackKind) ?? 'video';
  const existing = (found.trackMap.get('clips') as YClipsArray).length;
  const clip = createClip({
    media: params.media,
    start: Math.max(0, params.start),
    duration: params.duration,
    colorIndex: found.index + existing,
    trackKind: kind,
  });
  appendClip(doc, params.trackId, clip);
  return clip.id;
}

export function updateClip(doc: Y.Doc, clipId: string, patch: Partial<Clip>): void {
  const loc = locateClip(doc, clipId);
  if (!loc) return;
  doc.transact(() => {
    for (const key of Object.keys(patch) as Array<keyof Clip>) {
      if (patch[key] !== undefined) loc.clipMap.set(key, patch[key]);
    }
  }, LOCAL_ORIGIN);
}

export function removeClip(doc: Y.Doc, clipId: string): void {
  const loc = locateClip(doc, clipId);
  if (!loc) return;
  doc.transact(() => loc.clips.delete(loc.clipIndex, 1), LOCAL_ORIGIN);
}

/** Déplace un clip (début sur la timeline, éventuellement vers une piste de même type). */
export function moveClip(doc: Y.Doc, clipId: string, newStart: number, newTrackId?: string): void {
  const loc = locateClip(doc, clipId);
  if (!loc) return;
  const start = Math.max(0, Math.round(newStart * 1000) / 1000);
  if (!newTrackId || newTrackId === loc.trackMap.get('id')) {
    doc.transact(() => loc.clipMap.set('start', start), LOCAL_ORIGIN);
    return;
  }
  const target = findTrackMap(doc, newTrackId);
  if (!target) return;
  if (target.trackMap.get('kind') !== loc.trackMap.get('kind')) return; // pas de mélange vidéo/audio
  if (target.trackMap.get('locked')) return;
  doc.transact(() => {
    const srcClips = loc.trackMap.get('clips') as YClipsArray;
    const dstClips = target.trackMap.get('clips') as YClipsArray;
    const clone = clipToYMap(mapToClip(loc.clipMap));
    clone.set('start', start);
    // Nouvel id pour éviter deux clips homonymes si le déplacement est annulé par le CRDT.
    clone.set('id', uid('clip'));
    dstClips.push([clone]);
    srcClips.delete(loc.clipIndex, 1);
  }, LOCAL_ORIGIN);
}

/** Lame (blade) : coupe un clip à un temps absolu de la timeline. Renvoie l'id de la moitié droite. */
export function splitClipAt(doc: Y.Doc, clipId: string, time: number): string | null {
  const loc = locateClip(doc, clipId);
  if (!loc) return null;
  const clip = mapToClip(loc.clipMap);
  const EPS = 0.02;
  if (time <= clip.start + EPS || time >= clip.start + clip.duration - EPS) return null;
  const leftDuration = time - clip.start;
  const rightDuration = clip.duration - leftDuration;
  const rightId = uid('clip');
  const right: Clip = {
    ...JSON.parse(JSON.stringify(clip)),
    id: rightId,
    start: time,
    duration: rightDuration,
    inPoint: clip.inPoint + leftDuration * clip.speed,
    fadeIn: 0,
    transitionIn: null,
    keyframes: clip.keyframes
      .filter((k) => k.time >= leftDuration)
      .map((k) => ({ ...k, id: uid('kf'), time: k.time - leftDuration })),
  };
  const leftKeyframes = clip.keyframes.filter((k) => k.time < leftDuration);
  doc.transact(() => {
    loc.clipMap.set('duration', leftDuration);
    loc.clipMap.set('fadeOut', Math.min(clip.fadeOut, leftDuration));
    loc.clipMap.set('transitionOut', null);
    loc.clipMap.set('keyframes', leftKeyframes);
    loc.clips.push([clipToYMap(right)]);
  }, LOCAL_ORIGIN);
  return rightId;
}

export interface TrimResult {
  ok: boolean;
  reason?: string;
}

/**
 * Rogne un bord du clip.
 *  - edge 'start' : newTime est le nouveau début timeline ; on avance inPoint d'autant.
 *  - edge 'end'   : newTime est la nouvelle fin timeline ; la durée suit.
 */
export function trimClip(doc: Y.Doc, clipId: string, edge: 'start' | 'end', newTime: number): TrimResult {
  const loc = locateClip(doc, clipId);
  if (!loc) return { ok: false, reason: 'clip introuvable' };
  const clip = mapToClip(loc.clipMap);
  const MIN = 0.1;
  if (edge === 'start') {
    const maxStart = clip.start + clip.duration - MIN;
    const minStart = Math.max(0, clip.start - clip.inPoint / Math.max(0.0001, clip.speed));
    const start = Math.min(maxStart, Math.max(minStart, newTime));
    const delta = start - clip.start;
    doc.transact(() => {
      loc.clipMap.set('start', start);
      loc.clipMap.set('duration', clip.duration - delta);
      loc.clipMap.set('inPoint', Math.max(0, clip.inPoint + delta * clip.speed));
    }, LOCAL_ORIGIN);
    return { ok: true };
  }
  const end = Math.max(clip.start + MIN, newTime);
  doc.transact(() => loc.clipMap.set('duration', end - clip.start), LOCAL_ORIGIN);
  return { ok: true };
}

export function duplicateClip(doc: Y.Doc, clipId: string): string | null {
  const loc = locateClip(doc, clipId);
  if (!loc) return null;
  const copy: Clip = { ...JSON.parse(JSON.stringify(mapToClip(loc.clipMap))), id: uid('clip') };
  copy.start = copy.start + copy.duration;
  doc.transact(() => loc.clips.push([clipToYMap(copy)]), LOCAL_ORIGIN);
  return copy.id;
}

/* ================================================================== */
/* Images clés                                                         */
/* ================================================================== */

export function addKeyframe(doc: Y.Doc, clipId: string, kf: Omit<Keyframe, 'id'>): string | null {
  const loc = locateClip(doc, clipId);
  if (!loc) return null;
  const clip = mapToClip(loc.clipMap);
  const keyframe: Keyframe = { ...kf, id: uid('kf'), time: Math.max(0, Math.min(clip.duration, kf.time)) };
  const keyframes = [...clip.keyframes.filter((k) => !(k.property === keyframe.property && Math.abs(k.time - keyframe.time) < 0.001)), keyframe];
  doc.transact(() => loc.clipMap.set('keyframes', keyframes), LOCAL_ORIGIN);
  return keyframe.id;
}

export function removeKeyframe(doc: Y.Doc, clipId: string, keyframeId: string): void {
  const loc = locateClip(doc, clipId);
  if (!loc) return;
  const clip = mapToClip(loc.clipMap);
  doc.transact(() => loc.clipMap.set('keyframes', clip.keyframes.filter((k) => k.id !== keyframeId)), LOCAL_ORIGIN);
}

export function clearKeyframes(doc: Y.Doc, clipId: string): void {
  updateClip(doc, clipId, { keyframes: [] });
}

/* ================================================================== */
/* Fusion d'un import (remplacement complet)                           */
/* ================================================================== */

export { defaultGrade };
