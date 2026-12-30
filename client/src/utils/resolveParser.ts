/**
 * resolveParser.ts — pont d'échange entre OpenReel Studio et DaVinci Resolve.
 * ---------------------------------------------------------------------------
 * Trois formats :
 *  1. FCPXML 1.10 (Final Cut Pro XML) : lecture + écriture. C'est le format
 *     d'échange le plus riche et le plus fiable pour Resolve
 *     (Fichier > Importer > Timeline… puis choisir le .fcpxml).
 *  2. EDL CMX3600 : lecture + écriture (Fichier > Importer > Timeline… .edl).
 *     Format texte universel, sans effets ni clés : coupes, pistes, TC.
 *  3. DRP (DaVinci Resolve Project) : lecture + « recompression ».
 *
 * ⚠️ Vérité sur le format .drp : un export natif de DaVinci Resolve est une
 * archive PROPRIÉTAIRE et non documentée. Ce n'est pas un ZIP standard : son
 * en-tête n'est pas « PK ». On ne peut donc pas le reconstruire à l'identique
 * sans ingénierie inverse. Ce module :
 *   - accepte un .drp qui se trouve être un ZIP (certains exports/outils
 *     communautaires) ou une archive ZIP contenant des XML/FCPXML/EDL, et en
 *     extrait la structure (Media Pool + timelines) ;
 *   - sinon, signale clairement que le binaire natif n'est pas lisible et
 *     propose l'import FCPXML/EDL ;
 *   - à l'export, produit un « paquet .drp OpenReel » (ZIP, extension .drp)
 *     contenant project.json + Timeline.fcpxml + Timeline.edl : il se réimporte
 *     dans OpenReel et le FCPXML qu'il contient s'importe dans Resolve. Ce
 *     n'est PAS un projet natif Resolve et le nom de fichier le rappelle
 *     (*.openreel.drp).
 */

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type {
  Clip,
  CurvePoint,
  Grade,
  Keyframe,
  MediaAsset,
  ProjectSnapshot,
  Track,
} from '../types/project';
import { createClip, createTrack, defaultGrade, defaultMeta, uid } from './defaults';
import { clamp, round } from './format';

/* ================================================================== */
/* Types d'échange                                                     */
/* ================================================================== */

export interface ImportedClip {
  name: string;
  mediaName: string;
  /** Piste d'origine : 0 = piste principale, >0 = piste connectée / lane. */
  trackIndex: number;
  kind: 'video' | 'audio';
  start: number; // secondes sur la timeline
  duration: number;
  inPoint: number; // secondes dans le média
  opacity?: number;
  transform?: { x: number; y: number; scale: number; rotation: number };
  grade?: Grade;
  volume?: number;
  fadeIn?: number;
  fadeOut?: number;
}

export interface ImportedTimeline {
  name: string;
  fps: number;
  width: number;
  height: number;
  clips: ImportedClip[];
  warnings: string[];
  sourceFormat: 'fcpxml' | 'edl' | 'drp' | 'json';
}

export interface DrpEntryInfo {
  path: string;
  size: number;
  kind: 'xml' | 'fcpxml' | 'json' | 'other';
}

export interface DrpReadResult {
  /** Nom du projet si trouvé dans les métadonnées. */
  name: string;
  entries: DrpEntryInfo[];
  timelines: ImportedTimeline[];
  /** Contenu brut des XML utiles (pour inspection / ré-export). */
  xmlFiles: Array<{ path: string; content: string }>;
  warnings: string[];
  /** true si l'archive a été reconnue comme ZIP (donc modifiable). */
  repackable: boolean;
}

export class ResolveParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ResolveParseError';
  }
}

/* ================================================================== */
/* Utilitaires communs                                                 */
/* ================================================================== */

const VIDEO_EXT = ['mp4', 'mov', 'mxf', 'mkv', 'webm', 'm4v', 'avi'];
const AUDIO_EXT = ['wav', 'mp3', 'aac', 'm4a', 'flac', 'aif', 'aiff', 'ogg'];

function extOf(name: string): string {
  const clean = name.split('?')[0].split('#')[0];
  const m = /\.([a-zA-Z0-9]+)$/.exec(clean);
  return m ? m[1].toLowerCase() : '';
}

function isAudioName(name: string): boolean {
  return AUDIO_EXT.includes(extOf(name));
}

function mediaKind(name: string): 'video' | 'audio' | 'image' {
  const e = extOf(name);
  if (AUDIO_EXT.includes(e)) return 'audio';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'exr', 'dpx', 'avif'].includes(e)) return 'image';
  return 'video';
}

function baseName(path: string): string {
  const clean = path.replace(/^file:\/\//, '').replace(/\\/g, '/');
  const parts = clean.split('/');
  const last = parts[parts.length - 1] || clean;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** XML sûr : échappe les cinq entités, retire les caractères de contrôle interdits. */
function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&');
}

/** Lit un attribut dans une balise (guillemets simples ou doubles). */
function attr(tag: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`);
  const m = re.exec(tag);
  if (!m) return undefined;
  return unescapeXml(m[2] !== undefined ? m[2] : m[3] ?? '');
}

/** « 300/30s », « 10s », « 0 » → secondes. */
export function parseFCPDuration(value: string | undefined): number {
  if (!value) return 0;
  const v = value.trim();
  if (v === '0' || v === '0s') return 0;
  const m = /^(-?\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?s?$/.exec(v);
  if (!m) return 0;
  const num = parseFloat(m[1]);
  const den = m[2] ? parseFloat(m[2]) : 1;
  return den === 0 ? 0 : num / den;
}

/** Secondes → durée rationnelle FCPXML calée sur les images (« 450/30s »). */
export function formatFCPDuration(seconds: number, fps: number): string {
  const fpsInt = Math.max(1, Math.round(fps));
  const frames = Math.max(0, Math.round(seconds * fpsInt));
  return `${frames}/${fpsInt}s`;
}

/** Arrondi au multiple de 1/fps le plus proche (les coupes tombent sur une image). */
function snap(value: number, fps: number): number {
  return round(Math.round(value * fps) / fps, 6);
}

/** Nombre de pistes par type dans un projet. */
function videoTracks(project: ProjectSnapshot): Track[] {
  return project.tracks.filter((t) => t.kind === 'video');
}
function audioTracks(project: ProjectSnapshot): Track[] {
  return project.tracks.filter((t) => t.kind === 'audio');
}

export function projectDuration(project: ProjectSnapshot): number {
  let end = 0;
  for (const t of project.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.duration);
  return end;
}

/* ================================================================== */
/* 1. FCPXML — ÉCRITURE                                                */
/* ================================================================== */

export interface FCPXMLExportOptions {
  /** Chemin de base factice pour les médias (Resolve relance la recherche). */
  mediaRoot?: string;
  /** Version FCPXML (1.10 par défaut, lue par Resolve 18/19/20). */
  version?: string;
}

/**
 * Génère un FCPXML 1.10 :
 *  - piste vidéo principale (V1) dans la storyline principale, trous comblés
 *    par des <gap> pour conserver les positions ;
 *  - autres pistes vidéo et pistes audio en clips connectés (attribut lane
 *    négatif : -1, -2…), rattachés à l'élément principal qui les précède ;
 *  - les fondus et l'opacité statique sont traduits en <adjust-blend> /
 *    <adjust-volume> quand ils sont non nuls ;
 *  - l'étalonnage, les clés et les transformations ne sont pas normalisés en
 *    FCPXML (Resolve les ignore à l'import) : ils restent dans le project.json
 *    du paquet .drp OpenReel.
 */
export function generateFCPXML(project: ProjectSnapshot, options: FCPXMLExportOptions = {}): string {
  const fps = Math.max(1, Math.round(project.meta.fps || 30));
  const width = Math.round(project.meta.width || 1920);
  const height = Math.round(project.meta.height || 1080);
  const mediaRoot = (options.mediaRoot || '/Users/Shared/OpenReel Media').replace(/\/+$/, '');
  const version = options.version || '1.10';
  const formatName = `FFVideoFormat${height}p${fps}`;

  const vTracks = videoTracks(project);
  const aTracks = audioTracks(project);

  // Table des médias référencés.
  const assetIdByMedia = new Map<string, string>();
  const mediaList: Array<{ id: string; name: string; kind: 'video' | 'audio' | 'image'; duration: number; hasAudio: boolean }> = [];
  const mediaById = new Map(project.media.map((m) => [m.id, m]));
  const registerMedia = (m: { id: string; name: string; kind: string; duration: number; hasAudio?: boolean }): string => {
    let id = assetIdByMedia.get(m.id);
    if (!id) {
      id = `r${mediaList.length + 2}`;
      assetIdByMedia.set(m.id, id);
      mediaList.push({
        id,
        name: m.name,
        kind: m.kind as 'video' | 'audio' | 'image',
        duration: m.duration || 0,
        hasAudio: m.hasAudio !== false,
      });
    }
    return id;
  };

  // Tri des clips de la piste principale et calcul de leur durée totale.
  const primary = vTracks[0];
  const primaryClips = primary ? [...primary.clips].sort((a, b) => a.start - b.start) : [];
  const total = Math.max(0.001, projectDuration(project));

  interface Child {
    clip: Clip;
    track: Track;
    lane: number; // négatif
  }
  const connected: Child[] = [];
  vTracks.slice(1).forEach((t, i) => {
    [...t.clips].sort((a, b) => a.start - b.start).forEach((c) => connected.push({ clip: c, track: t, lane: -(i + 1) }));
  });
  aTracks.forEach((t, i) => {
    [...t.clips].sort((a, b) => a.start - b.start).forEach((c) => connected.push({ clip: c, track: t, lane: -(vTracks.length + i) }));
  });

  /** Sérialise un clip (asset-clip ou gap) ; `tag` vaut asset-clip ou gap. */
  const renderPrimaryItem = (c: Clip, offset: number): string => {
    const media = mediaById.get(c.mediaId);
    const ref = registerMedia(media || { id: c.mediaId, name: c.mediaName, kind: c.kind, duration: c.inPoint + c.duration, hasAudio: true });
    const lines: string[] = [];
    lines.push(
      `            <asset-clip ref="${ref}" name="${esc(c.mediaName)}" offset="${formatFCPDuration(offset, fps)}" start="${formatFCPDuration(c.inPoint, fps)}" duration="${formatFCPDuration(c.duration, fps)}" tcFormat="NDF" lane="0">`,
    );
    if (c.opacity < 0.999) lines.push(`              <adjust-blend amount="${round(c.opacity, 3)}"/>`);
    if (c.fadeIn > 0 || c.fadeOut > 0) {
      lines.push(`              <adjust-volume amount="0dB"/>`);
    }
    lines.push(`            </asset-clip>`);
    return lines.join('\n');
  };

  const renderGap = (offset: number, duration: number): string =>
    `            <gap name="Gap" offset="${formatFCPDuration(offset, fps)}" start="0s" duration="${formatFCPDuration(duration, fps)}"/>`;

  // Storyline principale : clips de V1 + gaps.
  let cursor = 0;
  const spineItems: Array<{ start: number; end: number; xml: string }> = [];
  for (const c of primaryClips) {
    if (c.start > cursor + 1e-4) {
      spineItems.push({ start: cursor, end: c.start, xml: renderGap(cursor, c.start - cursor) });
      cursor = c.start;
    }
    const start = Math.max(c.start, cursor);
    if (c.start < cursor - 1e-4) continue; // chevauchement : ignoré à l'écriture (impossible dans une storyline)
    spineItems.push({ start, end: start + c.duration, xml: renderPrimaryItem(c, start) });
    cursor = start + c.duration;
  }
  if (cursor < total - 1e-4) {
    spineItems.push({ start: cursor, end: total, xml: renderGap(cursor, total - cursor) });
  }
  if (spineItems.length === 0) {
    spineItems.push({ start: 0, end: total, xml: renderGap(0, total) });
  }

  const renderConnected = (child: Child): string => {
    const c = child.clip;
    const media = mediaById.get(c.mediaId);
    const ref = registerMedia(media || { id: c.mediaId, name: c.mediaName, kind: c.kind, duration: c.inPoint + c.duration, hasAudio: true });
    const isAudio = child.track.kind === 'audio';
    const lines: string[] = [];
    lines.push(
      `              <${isAudio ? 'asset-clip' : 'asset-clip'} ref="${ref}" name="${esc(c.mediaName)}" offset="${formatFCPDuration(c.inPoint, fps)}" start="0s" duration="${formatFCPDuration(c.duration, fps)}" tcFormat="NDF" lane="${child.lane}">`,
    );
    lines.push(`                <note>OpenReel timeline at ${formatFCPDuration(c.start, fps)}</note>`);
    if (c.opacity < 0.999) lines.push(`                <adjust-blend amount="${round(c.opacity, 3)}"/>`);
    lines.push(`              </asset-clip>`);
    return lines.join('\n');
  };

  // Rattache chaque clip connecté à l'élément de storyline qui le contient (ou le précède).
  const childrenByItem = new Map<number, Child[]>();
  for (const child of connected) {
    const mid = child.clip.start + child.clip.duration / 2;
    let host = spineItems.findIndex((it) => mid >= it.start && mid < it.end);
    if (host < 0) host = spineItems.findIndex((it) => it.start >= mid);
    if (host < 0) host = spineItems.length - 1;
    if (!childrenByItem.has(host)) childrenByItem.set(host, []);
    childrenByItem.get(host)!.push(child);
  }
  for (const [host, kids] of childrenByItem) {
    kids.sort((a, b) => a.lane - b.lane || a.clip.start - b.clip.start);
    // Les clips connectés s'insèrent avant la fermeture de la balise de l'élément hôte.
    const xml = spineItems[host].xml;
    const closeIdx = xml.lastIndexOf('</asset-clip>') >= 0 ? xml.lastIndexOf('</asset-clip>') : xml.lastIndexOf('/>');
    const isSelfClosingGap = xml.endsWith('/>');
    if (isSelfClosingGap) {
      const opened = xml.replace(/\s*\/>$/, '>');
      spineItems[host].xml = `${opened}\n${kids.map(renderConnected).join('\n')}\n            </gap>`;
    } else {
      spineItems[host].xml = `${xml.slice(0, closeIdx)}${kids.map(renderConnected).join('\n')}\n${xml.slice(closeIdx)}`;
    }
  }

  const resourcesXml = [
    `    <format id="r1" name="${esc(formatName)}" frameDuration="1/${fps}s" width="${width}" height="${height}" colorSpace="1-1-1 (Rec. 709)"/>`,
    ...mediaList.map((m) => {
      const path = `${mediaRoot}/${m.name}`;
      const dur = m.duration > 0 ? m.duration : 3600;
      const attrs =
        m.kind === 'audio'
          ? `hasVideo="0" hasAudio="1" audioSources="1" audioChannels="2" audioRate="48000"`
          : m.kind === 'image'
            ? `hasVideo="1" hasAudio="0" videoSources="1"`
            : `hasVideo="1" hasAudio="${m.hasAudio ? 1 : 0}" audioSources="${m.hasAudio ? 1 : 0}" audioChannels="${m.hasAudio ? 2 : 0}" audioRate="48000" videoSources="1"`;
      return `    <asset id="${m.id}" name="${esc(m.name)}" start="0s" duration="${formatFCPDuration(dur, fps)}" ${attrs}>
      <media-rep kind="original-media" src="file://${encodeURI(path)}"/>
    </asset>`;
    }),
  ].join('\n');

  const sequence = `        <sequence format="r1" duration="${formatFCPDuration(total, fps)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">
          <spine>
${spineItems.map((it) => it.xml).join('\n')}
          </spine>
        </sequence>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<!-- Généré par OpenReel Studio — FCPXML ${esc(version)} -->
<fcpxml version="${esc(version)}">
  <resources>
${resourcesXml}
  </resources>
  <library>
    <event name="${esc(project.meta.name || 'OpenReel')}">
      <project name="${esc(project.meta.name || 'OpenReel Timeline')}">
${sequence}
      </project>
    </event>
  </library>
</fcpxml>
`;
}

/* ================================================================== */
/* 2. FCPXML — LECTURE                                                 */
/* ================================================================== */

/** Extrait les balises auto-fermantes ou ouvrantes d'un nom donné. */
function findTags(xml: string, tagName: string): string[] {
  const re = new RegExp(`<${tagName}\\b[^>]*>`, 'g');
  return xml.match(re) || [];
}

/**
 * Parse un FCPXML (1.8 à 1.11) exporté par Resolve, Final Cut ou OpenReel.
 * On ne s'appuie pas sur le DOM (indisponible hors navigateur) : lecture par
 * expressions régulières et pile de balises légère : suffisant pour extraire
 * format, médias et tous les asset-clip (storyline + clips connectés).
 */
export function parseFCPXML(xmlInput: string, fallbackName = 'Import FCPXML'): ImportedTimeline {
  const xml = xmlInput.replace(/^\uFEFF/, '');
  if (!/<fcpxml\b/i.test(xml)) throw new ResolveParseError('Ce fichier ne contient pas de racine <fcpxml>.');
  const warnings: string[] = [];

  // --- Format ---------------------------------------------------------
  let fps = 30;
  let width = 1920;
  let height = 1080;
  const formatTags = findTags(xml, 'format');
  const fmtTag = formatTags.find((t) => attr(t, 'frameDuration')) || formatTags[0];
  if (fmtTag) {
    const fd = attr(fmtTag, 'frameDuration') || '';
    if (fd) {
      const sec = parseFCPDuration(fd);
      if (sec > 0) fps = round(1 / sec, 3);
    }
    const w = Number(attr(fmtTag, 'width'));
    const h = Number(attr(fmtTag, 'height'));
    if (w > 0) width = w;
    if (h > 0) height = h;
  }
  if (fps > 1 && Math.abs(fps - Math.round(fps)) < 0.02) fps = Math.round(fps);

  // --- Nom du projet ---------------------------------------------------
  let name = fallbackName;
  const projTag = findTags(xml, 'project')[0];
  if (projTag && attr(projTag, 'name')) name = attr(projTag, 'name')!;

  // --- Assets (ressources) --------------------------------------------
  const assetNameByRef = new Map<string, string>();
  const assetDurationByRef = new Map<string, number>();
  const assetTags = findTags(xml, 'asset');
  for (const t of assetTags) {
    const id = attr(t, 'id');
    if (!id) continue;
    let nm = attr(t, 'name') || '';
    if (!nm) {
      const rep = new RegExp(`<asset\\b[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</asset>`).exec(xml);
      const src = rep ? attr(rep[1], 'src') : undefined;
      nm = src ? baseName(src) : id;
    }
    assetNameByRef.set(id, nm);
    const dur = parseFCPDuration(attr(t, 'duration'));
    if (dur > 0) assetDurationByRef.set(id, dur);
  }

  // --- asset-clips ------------------------------------------------------
  const clips: ImportedClip[] = [];
  const openRe = /<asset-clip\b[^>]*>/g;
  let m: RegExpExecArray | null;
  let primaryCount = 0;
  while ((m = openRe.exec(xml))) {
    const tag = m[0];
    const ref = attr(tag, 'ref') || '';
    const clipName = attr(tag, 'name') || assetNameByRef.get(ref) || 'Média';
    const offset = parseFCPDuration(attr(tag, 'offset'));
    const start = parseFCPDuration(attr(tag, 'start'));
    const duration = parseFCPDuration(attr(tag, 'duration'));
    const laneRaw = attr(tag, 'lane');
    const lane = laneRaw !== undefined ? Number(laneRaw) : 0;
    if (!(duration > 0)) {
      warnings.push(`Clip « ${clipName} » ignoré : durée nulle ou illisible.`);
      continue;
    }
    const nm = clipName || assetNameByRef.get(ref) || `media_${ref}`;
    const nmLower = nm.toLowerCase();
    let kind: 'video' | 'audio' = isAudioName(nmLower) ? 'audio' : 'video';
    // Un asset déclaré audio-only force le type audio.
    const assetTag = assetTags.find((t) => attr(t, 'id') === ref);
    if (assetTag && attr(assetTag, 'hasVideo') === '0') kind = 'audio';

    // Dans la storyline principale, `offset` est le TC timeline ; pour un clip
    // connecté, l'offset FCPXML est relatif à l'hôte : on retombe sur l'ordre
    // d'apparition pour la piste principale, et sur un offset absolu si fourni
    // via notre balise <note>OpenReel timeline at …</note>.
    void offset;
    void start;
    let absStart: number | null = null;
    const noteRe = new RegExp(`<asset-clip\\b[^>]*\\bname="${clipName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>\\s*<note>OpenReel timeline at ([^<]+)</note>`);
    const noteMatch = noteRe.exec(xml);
    if (noteMatch) absStart = parseFCPDuration(noteMatch[1]);

    const trackIndex = lane === 0 ? 0 : Math.abs(lane);
    clips.push({
      name: clipName,
      mediaName: nm,
      trackIndex: lane === 0 ? 0 : Math.max(1, trackIndex),
      kind,
      start: absStart !== null ? absStart : offset,
      duration,
      inPoint: start,
    });
    if (lane === 0) primaryCount++;
  }

  // Dans la storyline, les offsets sont bien des positions timeline : on les garde.
  // Si tous les offsets primaires sont à 0 (export minimal), on chaîne les clips.
  const primary = clips.filter((c) => c.trackIndex === 0).sort((a, b) => a.start - b.start);
  if (primary.length > 1 && primary.every((c) => Math.abs(c.start) < 1e-6)) {
    let t = 0;
    for (const c of primary) {
      c.start = t;
      t += c.duration;
    }
    warnings.push('Offsets absents : les clips de la piste principale ont été chaînés dans l’ordre.');
  }
  if (primaryCount === 0) warnings.push('Aucun clip dans la storyline principale : seuls des clips connectés ont été trouvés.');

  return { name, fps, width, height, clips, warnings, sourceFormat: 'fcpxml' };
}

/* ================================================================== */
/* 3. EDL CMX3600 — ÉCRITURE                                           */
/* ================================================================== */

export interface EDLExportOptions {
  title?: string;
  fps?: number;
}

/** Convertit un temps en timecode non-drop 00:00:00:00. */
export function toTimecode(seconds: number, fps: number): string {
  const fpsInt = Math.max(1, Math.round(fps));
  const framesTotal = Math.max(0, Math.round(seconds * fpsInt));
  const f = framesTotal % fpsInt;
  const s = Math.floor(framesTotal / fpsInt) % 60;
  const m = Math.floor(framesTotal / (fpsInt * 60)) % 60;
  const h = Math.floor(framesTotal / (fpsInt * 3600)) % 24;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(h)}:${p(m)}:${p(s)}:${p(f)}`;
}

/** Parse un timecode HH:MM:SS:FF (ou HH:MM:SS;FF) en secondes. */
export function fromTimecode(tc: string, fps: number): number {
  const m = /^(\d{1,2}):(\d{2}):(\d{2})([:;])(\d{2})$/.exec(tc.trim());
  if (!m) return NaN;
  const [, h, mi, s, , f] = m;
  const fpsInt = Math.max(1, Math.round(fps));
  return Number(h) * 3600 + Number(mi) * 60 + Number(s) + Number(f) / fpsInt;
}

/**
 * Génère un EDL CMX3600 :
 *  - colonnes : n° événement, bobine (AX = source), canal, transition (C = cut),
 *    TC source in/out, TC enregistrement in/out ;
 *  - première piste vidéo en canal V, pistes audio en A, A2, A3… ;
 *  - pistes vidéo supplémentaires : canaux V2, V3… (extension lue par Resolve) ;
 *  - jamais d'effet : l'EDL ne décrit que des coupes.
 */
export function generateEDL(project: ProjectSnapshot, options: EDLExportOptions = {}): string {
  const fps = options.fps || project.meta.fps || 30;
  const title = (options.title || project.meta.name || 'OpenReel').replace(/[\r\n]+/g, ' ').slice(0, 70);
  const lines: string[] = [];
  lines.push(`TITLE: ${title}`);
  lines.push('FCM: NON-DROP FRAME');
  lines.push('');

  interface Ev {
    clip: Clip;
    channel: string;
    order: number;
  }
  const events: Ev[] = [];
  let vIdx = 0;
  for (const t of project.tracks) {
    if (t.kind === 'video') {
      const ch = vIdx === 0 ? 'V' : `V${vIdx + 1}`;
      for (const c of t.clips) events.push({ clip: c, channel: ch, order: vIdx * 1000 + c.start });
      vIdx++;
    } else {
      const aIndex = Number(t.name.replace(/\D/g, '')) || project.tracks.filter((x) => x.kind === 'audio').indexOf(t) + 1;
      const ch = aIndex <= 1 ? 'A' : `A${aIndex}`;
      for (const c of t.clips) events.push({ clip: c, channel: ch, order: 100000 + aIndex * 1000 + c.start });
    }
  }
  events.sort((a, b) => a.order - b.order || a.clip.start - b.clip.start);

  events.forEach((ev, i) => {
    const c = ev.clip;
    const srcIn = toTimecode(c.inPoint, fps);
    const srcOut = toTimecode(c.inPoint + c.duration, fps);
    const recIn = toTimecode(c.start, fps);
    const recOut = toTimecode(c.start + c.duration, fps);
    const num = String(i + 1).padStart(3, '0');
    lines.push(`${num}  AX       ${ev.channel.padEnd(5)}C        ${srcIn} ${srcOut} ${recIn} ${recOut}`);
    lines.push(`* FROM CLIP NAME: ${c.mediaName}`);
    if (c.opacity < 0.999) lines.push(`* OPACITY: ${round(c.opacity * 100, 1)}%`);
    lines.push('');
  });

  return lines.join('\n');
}

/* ================================================================== */
/* 4. EDL CMX3600 — LECTURE                                            */
/* ================================================================== */

export function parseEDL(text: string, fallbackName = 'Import EDL', fpsHint = 30): ImportedTimeline {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const warnings: string[] = [];
  let name = fallbackName;
  let fps = fpsHint;
  let pending: ImportedClip | null = null;
  const clips: ImportedClip[] = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^TITLE:\s*/i.test(line)) { name = line.replace(/^TITLE:\s*/i, '').trim() || name; continue; }
    if (/^FCM:\s*(NON-)?DROP\s*FRAME/i.test(line)) continue;
    if (line.startsWith('*')) {
      const from = /^\*\s*FROM CLIP NAME:\s*(.+)$/i.exec(line);
      if (from) {
        const nm = from[1].trim();
        if (pending) {
          pending.mediaName = nm;
          pending.name = nm;
        } else {
          // Commentaire orphelin (précède l'événement dans certains exports) : on le garde pour le prochain.
          clips.push({ name: nm, mediaName: nm, trackIndex: 0, kind: 'video', start: 0, duration: 0, inPoint: 0 });
        }
        continue;
      }
      const src = /^\*\s*SOURCE FILE:\s*(.+)$/i.exec(line);
      if (src && pending) pending.mediaName = baseName(src[1].trim());
      continue;
    }
    // Ligne événement : 001  AX  V  C  00:00:00:00 00:00:05:00 00:00:00:00 00:00:05:00
    const ev = /^(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\d{1,2}:\d{2}:\d{2}[:;]\d{2})\s+(\d{1,2}:\d{2}:\d{2}[:;]\d{2})\s+(\d{1,2}:\d{2}:\d{2}[:;]\d{2})\s+(\d{1,2}:\d{2}:\d{2}[:;]\d{2})\s*$/.exec(line);
    if (!ev) continue;
    const [, , , channel, transition, srcInTC, srcOutTC, recInTC, recOutTC] = ev;
    if (transition.toUpperCase() !== 'C') {
      warnings.push(`Transition « ${transition} » sur l’événement ${ev[1]} : importée comme coupe simple.`);
    }
    const inPoint = fromTimecode(srcInTC, fps);
    const srcOut = fromTimecode(srcOutTC, fps);
    const recIn = fromTimecode(recInTC, fps);
    const recOut = fromTimecode(recOutTC, fps);
    if (![inPoint, srcOut, recIn, recOut].every(Number.isFinite)) {
      warnings.push(`Timecode illisible sur l’événement ${ev[1]}.`);
      continue;
    }
    const ch = channel.toUpperCase();
    const kind: 'video' | 'audio' = ch.startsWith('A') ? 'audio' : 'video';
    const chNum = Number(ch.replace(/^[VA]/, '')) || 1;
    // On place la piste 1 sur l'index 0, la piste 2 sur 1, etc.
    const trackIndex = chNum - 1;

    // Si un commentaire orphelin existe, on le récupère comme nom de média.
    let orphan: ImportedClip | undefined;
    const last = clips[clips.length - 1];
    if (last && last.duration === 0) orphan = clips.pop();

    pending = {
      name: orphan?.name || 'Média EDL',
      mediaName: orphan?.mediaName || orphan?.name || `media_${ev[2]}`,
      trackIndex,
      kind,
      start: round(recIn, 6),
      duration: round(Math.max(0, recOut - recIn), 6),
      inPoint: round(inPoint, 6),
    };
    clips.push(pending);
  }

  const valid = clips.filter((c) => c.duration > 0);
  if (valid.length === 0) throw new ResolveParseError('Aucun événement EDL lisible (format CMX3600 attendu).');
  if (valid.some((c) => !c.mediaName || c.mediaName === 'Média EDL')) {
    warnings.push('Certains clips n’ont pas de ligne « * FROM CLIP NAME » : relie-les à la main dans le Media Pool.');
  }
  return { name, fps, width: 1920, height: 1080, clips: valid, warnings, sourceFormat: 'edl' };
}

/* ================================================================== */
/* 5. DRP — LECTURE / RECOMPRESSION                                    */
/* ================================================================== */

function looksLikeZip(data: Uint8Array): boolean {
  return data.length >= 4 && data[0] === 0x50 && data[1] === 0x4b && (data[2] === 0x03 || data[2] === 0x05 || data[2] === 0x07);
}

function classifyEntry(path: string): DrpEntryInfo['kind'] {
  const lower = path.toLowerCase();
  if (lower.endsWith('.fcpxml') || lower.endsWith('.fcpxml.xml')) return 'fcpxml';
  if (lower.endsWith('.xml')) return 'xml';
  if (lower.endsWith('.json')) return 'json';
  return 'other';
}

/**
 * Lit un fichier .drp.
 *  - Si c'est un ZIP (signature PK) : liste les entrées, décode les XML/JSON
 *    texte et en extrait les timelines FCPXML/EDL trouvées.
 *  - Sinon : lève ResolveParseError avec un message explicite (binaire natif).
 */
export function readDRP(data: Uint8Array, fallbackName = 'Projet Resolve'): DrpReadResult {
  if (!looksLikeZip(data)) {
    throw new ResolveParseError(
      'Ce fichier .drp est un projet natif DaVinci Resolve (binaire propriétaire, non ZIP). ' +
        'OpenReel ne peut pas le décoder. Dans Resolve : Fichier > Exporter > Timeline… choisissez ' +
        'FCPXML ou EDL, puis importez ce fichier ici.',
    );
  }

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data);
  } catch (err) {
    throw new ResolveParseError(`Archive .drp illisible : ${(err as Error)?.message || err}`);
  }

  const entries: DrpEntryInfo[] = [];
  const xmlFiles: Array<{ path: string; content: string }> = [];
  const timelines: ImportedTimeline[] = [];
  const warnings: string[] = [];
  let name = fallbackName;

  for (const [path, bytes] of Object.entries(files)) {
    if (path.endsWith('/')) continue;
    const kind = classifyEntry(path);
    entries.push({ path, size: bytes.length, kind });
    if (kind === 'other') continue;
    // On ne décode en texte que les fichiers raisonnables (< 20 Mo) et non binaires.
    if (bytes.length > 20 * 1024 * 1024) {
      warnings.push(`${path} ignoré (${Math.round(bytes.length / 1024 / 1024)} Mo).`);
      continue;
    }
    let text: string;
    try {
      text = strFromU8(bytes);
    } catch {
      continue;
    }
    if (text.includes('\u0000')) continue; // binaire déguisé
    xmlFiles.push({ path, content: text });

    if (kind === 'fcpxml' || (kind === 'xml' && /<fcpxml\b/i.test(text))) {
      try {
        const tl = parseFCPXML(text, path);
        timelines.push(tl);
      } catch (err) {
        warnings.push(`${path}: ${(err as Error).message}`);
      }
      continue;
    }
    if (kind === 'json') {
      try {
        const parsed = JSON.parse(text) as Partial<ProjectSnapshot> & { name?: string };
        if (parsed && parsed.meta && Array.isArray(parsed.tracks)) {
          name = parsed.meta.name || name;
          timelines.push(projectToImported(parsed as ProjectSnapshot, 'json'));
        } else if (typeof parsed.name === 'string') {
          name = parsed.name;
        }
      } catch {
        /* JSON non exploitable */
      }
      continue;
    }
    if (kind === 'xml') {
      // Projet XML Resolve ou autre : on tente quelques indices de nom / de clips.
      const projName = /<project\b[^>]*\bname="([^"]+)"/i.exec(text)?.[1];
      if (projName && name === fallbackName) name = unescapeXml(projName);
      if (/<fcpxml\b/i.test(text) || /^\s*TITLE:/im.test(text)) {
        try {
          timelines.push(parseFCPXML(text, path));
        } catch {
          /* pas un FCPXML exploitable */
        }
      }
      try {
        if (/^\s*TITLE:/im.test(text)) timelines.push(parseEDL(text, path));
      } catch {
        /* pas un EDL */
      }
    }
  }

  if (timelines.length === 0) {
    warnings.push(
      'Archive lue, mais aucune timeline FCPXML/EDL/JSON exploitable trouvée. Les fichiers internes de Resolve ne sont pas documentés : importe la timeline en FCPXML depuis Resolve.',
    );
  }
  return { name, entries, timelines, xmlFiles, warnings, repackable: true };
}

/** Convertit un snapshot en ImportedTimeline (pour l’import JSON et les tests). */
export function projectToImported(project: ProjectSnapshot, sourceFormat: ImportedTimeline['sourceFormat'] = 'json'): ImportedTimeline {
  const clips: ImportedClip[] = [];
  project.tracks.forEach((t, ti) => {
    for (const c of t.clips) {
      clips.push({
        name: c.label || c.mediaName,
        mediaName: c.mediaName,
        trackIndex: ti,
        kind: t.kind,
        start: c.start,
        duration: c.duration,
        inPoint: c.inPoint,
      });
    }
  });
  return {
    name: project.meta.name,
    fps: project.meta.fps,
    width: project.meta.width,
    height: project.meta.height,
    clips,
    warnings: [],
    sourceFormat,
  };
}

/**
 * « Recompression » d'un DRP : relit l'archive ZIP, remplace le contenu du
 * paquet OpenReel par les timelines à jour, et réécrit un ZIP valide.
 * Les autres entrées (XML inconnus) sont recopiées telles quelles.
 */
export function recompressDRP(original: Uint8Array, replacements: Record<string, string | Uint8Array>): Uint8Array {
  let files: Record<string, Uint8Array>;
  if (looksLikeZip(original)) {
    files = unzipSync(original);
  } else {
    throw new ResolveParseError('Recompression impossible : le fichier source n’est pas une archive ZIP.');
  }
  const out: Record<string, Uint8Array> = {};
  for (const [path, bytes] of Object.entries(files)) out[path] = bytes;
  for (const [path, content] of Object.entries(replacements)) {
    out[path] = typeof content === 'string' ? strToU8(content) : content;
  }
  return zipSync(out, { level: 6 });
}

/* ================================================================== */
/* 6. Paquet .drp OpenReel (ZIP) — ÉCRITURE                            */
/* ================================================================== */

export interface DRPExportOptions {
  /** Ajoute un fichier LISEZ-MOI.txt dans l'archive. */
  includeReadme?: boolean;
}

/**
 * Construit le paquet « OpenReel » exporté en .openreel.drp :
 *   OpenReel/project.json      snapshot complet (grade, clés, transforms…)
 *   OpenReel/Timeline.fcpxml   timeline importable dans DaVinci Resolve
 *   OpenReel/Timeline.edl      timeline EDL de secours
 *   OpenReel/manifest.json     format, version, horodatage
 * C'est un ZIP standard : il se réimporte dans OpenReel (readDRP) et son
 * FCPXML s'importe dans Resolve. Ce n'est pas un projet natif Resolve.
 */
export function buildDRP(project: ProjectSnapshot, options: DRPExportOptions = {}): Uint8Array {
  const fcpxml = generateFCPXML(project);
  const edl = generateEDL(project);
  const manifest = {
    format: 'openreel-drp-bundle',
    version: 1,
    generator: 'OpenReel Studio 0.1.0',
    createdAt: new Date().toISOString(),
    projectName: project.meta.name,
    note: 'ZIP standard, pas un projet natif DaVinci Resolve. Importer Timeline.fcpxml dans Resolve.',
  };
  const files: Record<string, Uint8Array> = {
    'OpenReel/project.json': strToU8(JSON.stringify(stripRuntimeFields(project), null, 2)),
    'OpenReel/Timeline.fcpxml': strToU8(fcpxml),
    'OpenReel/Timeline.edl': strToU8(edl),
    'OpenReel/manifest.json': strToU8(JSON.stringify(manifest, null, 2)),
  };
  if (options.includeReadme !== false) {
    files['OpenReel/LISEZ-MOI.txt'] = strToU8(
      [
        'Paquet OpenReel Studio (.openreel.drp)',
        '',
        'Ce fichier est une archive ZIP, pas un projet natif DaVinci Resolve.',
        '- Réimport dans OpenReel Studio : page Media > Importer > fichier .drp.',
        '- Import dans DaVinci Resolve : extraire OpenReel/Timeline.fcpxml,',
        '  puis Fichier > Importer > Timeline… > Timeline.fcpxml.',
        '',
        'Limites de l’échange : FCPXML/EDL transportent les coupes, pistes,',
        'positions et durées. L’étalonnage complet, les courbes et les images',
        'clés restent dans project.json (relus par OpenReel uniquement).',
      ].join('\n'),
    );
  }
  return zipSync(files, { level: 6 });
}

/** Retire les champs non sérialisables / runtime d'un snapshot (objet déjà JSON). */
function stripRuntimeFields(project: ProjectSnapshot): ProjectSnapshot {
  return {
    meta: { ...project.meta },
    media: project.media.map((m) => ({ ...m })),
    tracks: project.tracks.map((t) => ({ ...t, eq: { ...t.eq }, clips: t.clips.map((c) => cloneClip(c)) })),
  };
}

function cloneClip(c: Clip): Clip {
  return JSON.parse(JSON.stringify(c)) as Clip;
}

/* ================================================================== */
/* 7. Application d'une timeline importée au projet                    */
/* ================================================================== */

export interface ApplyImportOptions {
  /** 'replace' vide les pistes existantes ; 'append' ajoute à la suite. */
  mode?: 'replace' | 'append';
  /** Nom du fichier importé (affiché dans les messages). */
  filename?: string;
}

export interface ApplyImportResult {
  project: ProjectSnapshot;
  addedClips: number;
  createdMedia: number;
  warnings: string[];
}

/**
 * Transforme une timeline importée en pistes/clips OpenReel.
 * Les médias sont reliés PAR NOM DE FICHIER : si un média du projet porte le
 * même nom (insensible à la casse), on le réutilise ; sinon on crée une entrée
 * « manquante » que le monteur reliera à son fichier local dans la page Media.
 */
export function applyImportedTimeline(
  project: ProjectSnapshot,
  imported: ImportedTimeline,
  options: ApplyImportOptions = {},
): ApplyImportResult {
  const mode = options.mode || 'replace';
  const warnings = [...imported.warnings];
  const media = mode === 'replace' ? [] : [...project.media];
  const byName = new Map(media.map((m) => [m.name.toLowerCase(), m]));
  const fps = Math.max(1, imported.fps || project.meta.fps || 30);

  let createdMedia = 0;
  const ensureMedia = (clip: ImportedClip): MediaAsset => {
    const key = clip.mediaName.toLowerCase();
    const found = byName.get(key);
    if (found) return found;
    const kind = clip.kind === 'audio' ? 'audio' : mediaKind(clip.mediaName) === 'image' ? 'image' : 'video';
    const asset: MediaAsset = {
      id: uid('med'),
      name: clip.mediaName,
      kind,
      duration: Math.max(clip.inPoint + clip.duration, 0.1),
      width: imported.width,
      height: imported.height,
      hasAudio: kind !== 'image',
      addedAt: Date.now(),
    };
    createdMedia++;
    byName.set(key, asset);
    media.push(asset);
    return asset;
  };

  // Regroupement par (kind, trackIndex).
  const buckets = new Map<string, ImportedClip[]>();
  for (const c of imported.clips) {
    const k = `${c.kind}:${c.trackIndex}`;
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k)!.push(c);
  }
  // Pistes : on crée d'abord les pistes vidéo (index croissant), puis audio.
  const keys = Array.from(buckets.keys()).sort((a, b) => {
    const [ka, ia] = a.split(':');
    const [kb, ib] = b.split(':');
    if (ka !== kb) return ka === 'video' ? -1 : 1;
    return Number(ia) - Number(ib);
  });

  const tracks: Track[] = mode === 'replace' ? [] : project.tracks.map((t) => ({ ...t, clips: [...t.clips] }));
  const offset = mode === 'append' ? Math.ceil(projectDuration(project) * fps) / fps : 0;
  let vCount = tracks.filter((t) => t.kind === 'video').length;
  let aCount = tracks.filter((t) => t.kind === 'audio').length;
  let addedClips = 0;

  for (const key of keys) {
    const [kind, idxStr] = key.split(':');
    const ck = kind as 'video' | 'audio';
    const idx = Number(idxStr);
    // Réutilise la piste existante de même type et même rang (en mode append on ajoute à la fin).
    let track: Track | undefined;
    if (mode === 'replace') {
      if (ck === 'video') { track = createTrack('video', ++vCount); }
      else { track = createTrack('audio', ++aCount); }
      tracks.push(track);
    } else {
      const sameKind = tracks.filter((t) => t.kind === ck);
      track = sameKind[idx] || sameKind[sameKind.length - 1];
      if (!track) {
        track = createTrack(ck, ck === 'video' ? ++vCount : ++aCount);
        tracks.push(track);
      }
    }

    const list = buckets.get(key)!.sort((a, b) => a.start - b.start);
    for (const ic of list) {
      const asset = ensureMedia(ic);
      const clip = createClip({
        media: asset,
        start: round(ic.start + offset, 6),
        inPoint: ic.inPoint,
        duration: round(ic.duration, 6),
        colorIndex: tracks.indexOf(track),
        trackKind: ck,
      });
      // Un média importé garde sa durée réelle même si le clip est plus court.
      track.clips.push(clip);
      addedClips++;
    }
  }

  // Tri des pistes : vidéo d'abord (par nom), puis audio.
  tracks.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'video' ? -1 : 1));

  const next: ProjectSnapshot = {
    meta: {
      ...project.meta,
      name: mode === 'replace' && imported.name ? imported.name : project.meta.name,
      fps: imported.fps && imported.fps > 0 ? imported.fps : project.meta.fps,
      width: imported.width || project.meta.width,
      height: imported.height || project.meta.height,
    },
    media,
    tracks,
  };
  return { project: next, addedClips, createdMedia, warnings };
}

/* ================================================================== */
/* 8. Aides UI                                                         */
/* ================================================================== */

export function summarizeImport(tl: ImportedTimeline): string {
  const v = new Set(tl.clips.filter((c) => c.kind === 'video').map((c) => c.trackIndex)).size;
  const a = new Set(tl.clips.filter((c) => c.kind === 'audio').map((c) => c.trackIndex)).size;
  return `${tl.clips.length} clip(s), ${v} piste(s) vidéo, ${a} piste(s) audio, ${tl.fps} i/s`;
}

/** Détecte le format d'un fichier texte importé. */
export function detectTimelineFormat(text: string, filename = ''): 'fcpxml' | 'edl' | null {
  const lower = filename.toLowerCase();
  if (/<fcpxml\b/i.test(text) || lower.endsWith('.fcpxml') || lower.endsWith('.fcpxml.xml')) return 'fcpxml';
  if (/^\s*TITLE:/im.test(text) && /FCM:\s*(NON-)?DROP/i.test(text)) return 'edl';
  if (lower.endsWith('.edl')) return 'edl';
  return null;
}

/** Petit utilitaire : convertit un hex #rrggbb en triplet 0..1 (pour les courbes). */
export function hexToRgb01(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export { clamp as clamp01, defaultGrade, defaultMeta };
export type { CurvePoint, Keyframe };
