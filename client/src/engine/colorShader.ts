/**
 * Shaders WebGL d'étalonnage (page Color).
 * Un seul programme par plan :
 *   - géométrie : quad dont on applique transformation (position, échelle, rotation) ;
 *   - couleur : température, lift, gamma, gain, contraste, saturation puis
 *     courbes RVB via une texture LUT 256×1 générée depuis les points de contrôle.
 * Le tout en GLSL ES 1.0 (compatible WebGL1 et WebGL2).
 */
import type { Curves, CurvePoint, Grade } from '../types/project';

export const GRADE_VERTEX_SHADER = `
attribute vec2 a_pos;          // coin du quad 0..1
uniform vec2 u_scale;          // échelle du quad en espace NDC (ajustée au format du média)
uniform vec2 u_offset;         // translation NDC
uniform float u_rotation;      // radians
varying vec2 v_uv;

void main() {
  vec2 p = (a_pos - 0.5) * 2.0;   // -1..1
  p *= u_scale;
  float c = cos(u_rotation);
  float s = sin(u_rotation);
  p = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
  p += u_offset;
  gl_Position = vec4(p, 0.0, 1.0);
  // Les textures vidéo sont retournées verticalement dans WebGL.
  v_uv = vec2(a_pos.x, 1.0 - a_pos.y);
}
`;

export const GRADE_FRAGMENT_SHADER = `
precision highp float;
varying vec2 v_uv;

uniform sampler2D u_tex;
uniform sampler2D u_lut;        // 256×1 : courbe combinée (master + canal) par composante
uniform float u_opacity;
uniform vec3 u_lift;
uniform vec3 u_gamma;
uniform vec3 u_gain;
uniform float u_saturation;
uniform float u_contrast;
uniform float u_temperature;    // -1..1
uniform float u_useLut;         // 1 si les courbes ne sont pas neutres
uniform float u_passThrough;    // 1 : pas de traitement couleur (image sans étalonnage)

vec3 applyCurve(vec3 c) {
  // La LUT stocke, pour chaque canal, la sortie voulue de la courbe (canal puis master).
  return vec3(
    texture2D(u_lut, vec2(clamp(c.r, 0.0, 1.0), 0.5)).r,
    texture2D(u_lut, vec2(clamp(c.g, 0.0, 1.0), 0.5)).g,
    texture2D(u_lut, vec2(clamp(c.b, 0.0, 1.0), 0.5)).b
  );
}

void main() {
  vec4 src = texture2D(u_tex, v_uv);
  vec3 c = src.rgb;

  if (u_passThrough < 0.5) {
    // 1. Température : réchauffe (rouge +, bleu -) ou refroidit.
    c.r += u_temperature * 0.10;
    c.b -= u_temperature * 0.10;

    // 2. Lift : relève les basses lumières sans écraser les hautes.
    c = c + u_lift * (1.0 - c);

    // 3. Gamma par canal.
    c = pow(max(c, vec3(0.0)), vec3(1.0) / max(u_gamma, vec3(0.05)));

    // 4. Gain.
    c *= u_gain;

    // 5. Contraste autour du gris moyen.
    c = (c - 0.5) * u_contrast + 0.5;

    // 6. Saturation (luma Rec.709).
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(luma), c, u_saturation);

    c = clamp(c, 0.0, 1.0);

    // 7. Courbes RVB (LUT).
    if (u_useLut > 0.5) c = clamp(applyCurve(c), 0.0, 1.0);
  }

  gl_FragColor = vec4(c, src.a * u_opacity);
}
`;

export const GRADE_VERTEX_SHADER_V2 = GRADE_VERTEX_SHADER;

export type UniformName =
  | 'u_tex' | 'u_lut' | 'u_scale' | 'u_offset' | 'u_rotation' | 'u_opacity'
  | 'u_lift' | 'u_gamma' | 'u_gain' | 'u_saturation' | 'u_contrast'
  | 'u_temperature' | 'u_useLut' | 'u_passThrough';

/* ------------------------------------------------------------------ */
/* Courbes → LUT                                                       */
/* ------------------------------------------------------------------ */

/** Évalue une courbe définie par des points [x,y] (0..1), en interpolation linéaire. */
export function evaluateCurve(points: CurvePoint[], x: number): number {
  if (!points || points.length === 0) return x;
  const pts = [...points].sort((a, b) => a[0] - b[0]);
  const cx = Math.min(1, Math.max(0, x));
  if (cx <= pts[0][0]) return pts[0][1];
  if (cx >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (cx >= a[0] && cx <= b[0]) {
      const span = Math.max(1e-6, b[0] - a[0]);
      const u = (cx - a[0]) / span;
      // Adoucit légèrement la pente (Catmull-Rom simplifié vers Hermite).
      const s = u * u * (3 - 2 * u);
      const t = (u + s) / 2;
      return a[1] + (b[1] - a[1]) * t;
    }
  }
  return pts[pts.length - 1][1];
}

export function isCurveNeutral(points: CurvePoint[]): boolean {
  if (!points || points.length <= 2) return true;
  return points.every(([x, y]) => Math.abs(x - y) < 0.004);
}

export function curvesAreNeutral(curves: Curves): boolean {
  return isCurveNeutral(curves.master) && isCurveNeutral(curves.r) && isCurveNeutral(curves.g) && isCurveNeutral(curves.b);
}

/**
 * Construit la LUT RGBA 256×1 : pour chaque canal, on applique d'abord la
 * courbe du canal, puis la courbe maître. Retourne un Uint8Array(256*4).
 */
export function buildCurveLUT(curves: Curves): Uint8Array {
  const lut = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    const rv = evaluateCurve(curves.master, evaluateCurve(curves.r, x));
    const gv = evaluateCurve(curves.master, evaluateCurve(curves.g, x));
    const bv = evaluateCurve(curves.master, evaluateCurve(curves.b, x));
    lut[i * 4 + 0] = Math.round(Math.min(1, Math.max(0, rv)) * 255);
    lut[i * 4 + 1] = Math.round(Math.min(1, Math.max(0, gv)) * 255);
    lut[i * 4 + 2] = Math.round(Math.min(1, Math.max(0, bv)) * 255);
    lut[i * 4 + 3] = 255;
  }
  return lut;
}

/** Un grade est neutre si aucun réglage ne modifie l'image. */
export function isGradeNeutral(grade: Grade | undefined | null): boolean {
  if (!grade) return true;
  const eq = (a: number, b: number) => Math.abs(a - b) < 1e-4;
  return (
    grade.lift.every((v) => eq(v, 0)) &&
    grade.gamma.every((v) => eq(v, 1)) &&
    grade.gain.every((v) => eq(v, 1)) &&
    eq(grade.saturation, 1) &&
    eq(grade.contrast, 1) &&
    eq(grade.temperature, 0) &&
    curvesAreNeutral(grade.curves)
  );
}

/** Palette prédéfinie de looks rapides (appliqués depuis la page Color). */
export interface GradePreset {
  id: string;
  label: string;
  grade: Grade;
}

function presetGrade(patch: Partial<Grade>): Grade {
  const base: Grade = {
    lift: [0, 0, 0],
    gamma: [1, 1, 1],
    gain: [1, 1, 1],
    saturation: 1,
    contrast: 1,
    temperature: 0,
    curves: {
      master: [[0, 0], [1, 1]],
      r: [[0, 0], [1, 1]],
      g: [[0, 0], [1, 1]],
      b: [[0, 0], [1, 1]],
    },
  };
  return { ...base, ...patch };
}

export const GRADE_PRESETS: GradePreset[] = [
  { id: 'neutral', label: 'Neutre', grade: presetGrade({}) },
  { id: 'teal-orange', label: 'Teal & Orange', grade: presetGrade({ lift: [-0.02, 0.0, 0.03], gain: [1.1, 1.0, 0.92], saturation: 1.12, contrast: 1.08 }) },
  { id: 'film', label: 'Film doux', grade: presetGrade({ lift: [0.03, 0.03, 0.035], gain: [0.98, 0.97, 0.94], saturation: 0.88, contrast: 0.95, temperature: 0.08 }) },
  { id: 'nuit', label: 'Nuit bleue', grade: presetGrade({ lift: [0.0, 0.005, 0.025], gamma: [0.95, 0.98, 1.05], gain: [0.9, 0.95, 1.05], saturation: 0.9, contrast: 1.05, temperature: -0.25 }) },
  { id: 'n&b', label: 'Noir & blanc', grade: presetGrade({ saturation: 0, contrast: 1.12 }) },
  { id: 'solaire', label: 'Solaire', grade: presetGrade({ gain: [1.06, 1.03, 0.98], saturation: 1.15, contrast: 1.05, temperature: 0.22 }) },
];
