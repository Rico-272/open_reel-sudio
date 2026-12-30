/**
 * Modèle de données OpenReel Studio.
 * Le document collaboratif (Yjs) stocke exactement ces structures ; le serveur
 * ne voit que ce JSON/CRDT, jamais les fichiers médias.
 */

export type TrackKind = 'video' | 'audio';
export type MediaKind = 'video' | 'audio' | 'image';

export type RGB = [number, number, number]; // 0..1
export type CurvePoint = [number, number]; // x = entrée 0..1, y = sortie 0..1

export interface Curves {
  master: CurvePoint[];
  r: CurvePoint[];
  g: CurvePoint[];
  b: CurvePoint[];
}

/** Étalonnage d'un plan (page Color). Neutre : lift 0, gamma 1, gain 1, saturation 1, contraste 1. */
export interface Grade {
  lift: RGB;
  gamma: RGB;
  gain: RGB;
  saturation: number;
  contrast: number;
  temperature: number; // -1 (froid) .. +1 (chaud)
  curves: Curves;
}

export interface Transform {
  x: number; // décalage en % de la largeur du cadre (-100..100)
  y: number; // décalage en % de la hauteur (-100..100)
  scale: number; // 1 = 100 %
  rotation: number; // degrés
}

export type TransitionType = 'fade' | 'dipBlack' | 'dissolve';

export interface Transition {
  type: TransitionType;
  duration: number; // secondes
}

export type KeyframeProperty = 'opacity' | 'scale' | 'x' | 'y' | 'rotation' | 'volume';
export type Easing = 'linear' | 'easeInOut' | 'hold';

export interface Keyframe {
  id: string;
  property: KeyframeProperty;
  /** Temps relatif au début du plan, en secondes. */
  time: number;
  value: number;
  easing: Easing;
}

export interface Clip {
  id: string;
  mediaId: string;
  /** Nom de fichier d'origine : sert à relier les rushs locaux entre monteurs. */
  mediaName: string;
  kind: MediaKind;
  /** Début sur la timeline (secondes). */
  start: number;
  /** Durée sur la timeline (secondes). */
  duration: number;
  /** Point d'entrée dans le média source (secondes). */
  inPoint: number;
  speed: number;
  opacity: number; // 0..1
  transform: Transform;
  grade: Grade;
  volume: number; // 0..2 (1 = neutre)
  pan: number; // -1..1
  fadeIn: number; // secondes
  fadeOut: number; // secondes
  transitionIn: Transition | null;
  transitionOut: Transition | null;
  keyframes: Keyframe[];
  label: string;
  color: string;
}

export interface EqSettings {
  low: number; // gain dB, shelf basse (120 Hz)
  mid: number; // gain dB, peaking (1 kHz)
  high: number; // gain dB, shelf haute (8 kHz)
}

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
  muted: boolean;
  hidden: boolean;
  locked: boolean;
  /** Volume global de la tranche (page Fairlight), 0..2. */
  volume: number;
  pan: number; // -1..1
  eq: EqSettings;
  clips: Clip[];
}

export interface MediaAsset {
  id: string;
  name: string;
  kind: MediaKind;
  duration: number; // secondes (0 pour une image fixe)
  width: number;
  height: number;
  hasAudio: boolean;
  addedAt: number;
}

export interface ProjectMeta {
  name: string;
  fps: number;
  width: number;
  height: number;
  createdAt: number;
}

export interface ProjectSnapshot {
  meta: ProjectMeta;
  media: MediaAsset[];
  tracks: Track[];
}

export type EditorPage = 'media' | 'edit' | 'color' | 'fairlight' | 'deliver';

/** Curseur d'un monteur, diffusé par l'awareness Yjs. */
export interface PeerCursor {
  time: number | null;
  trackId: string | null;
  clipId: string | null;
  page?: EditorPage;
}

export interface PeerUser {
  id: string;
  name: string;
  color: string;
  cursor?: PeerCursor;
}
