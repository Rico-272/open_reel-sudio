/**
 * Moteur de rendu temps réel (WebGL 1.0).
 * ---------------------------------------
 * Compose à chaque image le programme (timeline) :
 *   - parcourt les pistes vidéo de la plus basse à la plus haute ;
 *   - pour chaque clip actif au temps t, dessine sa source (vidéo ou image)
 *     dans un quad texturé, avec transformation (position, échelle, rotation),
 *     opacité (clé + fondus + transitions) et étalonnage complet (shader) ;
 *   - les pistes audio ne sont pas dessinées (voir AudioEngine).
 *
 * Le canvas est aussi la source de l'export (captureStream) et des
 * oscilloscopes (waveform / parade lisent ses pixels).
 */
import type { Clip, Grade, ProjectSnapshot, Track } from '../types/project';
import { interpolateKeyframes } from '../utils/format';
import { buildCurveLUT, curvesAreNeutral, GRADE_FRAGMENT_SHADER, GRADE_VERTEX_SHADER, isGradeNeutral } from './colorShader';
import { getOrCreateImageElement, getOrCreateVideoElement } from './mediaLibrary';

export interface RenderFrameOptions {
  /** Désactive l'étalonnage (utile pour un avant/après ou les scopes bruts). */
  bypassGrade?: boolean;
  /** Affiche un damier derrière les images (transparence). */
  checker?: boolean;
}

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('WebGL: allocation shader impossible');
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`WebGL: compilation shader échouée — ${log}`);
  }
  return sh;
}

export class FrameRenderer {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext;
  private program: WebGLProgram;
  private buffer: WebGLBuffer;
  private tex: WebGLTexture;
  private lutTex: WebGLTexture;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private lutCacheKey = '';
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, antialias: true, alpha: false, premultipliedAlpha: false });
    if (!gl) throw new Error('WebGL indisponible dans ce navigateur.');
    this.gl = gl;

    const vs = compile(gl, gl.VERTEX_SHADER, GRADE_VERTEX_SHADER);
    const fs = compile(gl, gl.FRAGMENT_SHADER, GRADE_FRAGMENT_SHADER);
    const program = gl.createProgram();
    if (!program) throw new Error('WebGL: programme impossible');
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`WebGL: édition de liens échouée — ${gl.getProgramInfoLog(program)}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.program = program;
    gl.useProgram(program);

    // Quad 0..1 en triangle strip.
    const buffer = gl.createBuffer();
    if (!buffer) throw new Error('WebGL: buffer impossible');
    this.buffer = buffer;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(program, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    // Texture principale.
    const tex = gl.createTexture();
    const lutTex = gl.createTexture();
    if (!tex || !lutTex) throw new Error('WebGL: texture impossible');
    this.tex = tex;
    this.lutTex = lutTex;
    for (const t of [tex, lutTex]) {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }

    const uniformNames = [
      'u_tex', 'u_lut', 'u_scale', 'u_offset', 'u_rotation', 'u_opacity',
      'u_lift', 'u_gamma', 'u_gain', 'u_saturation', 'u_contrast',
      'u_temperature', 'u_useLut', 'u_passThrough',
    ];
    for (const n of uniformNames) this.loc[n] = gl.getUniformLocation(program, n);

    gl.uniform1i(this.loc.u_tex, 0);
    gl.uniform1i(this.loc.u_lut, 1);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    // LUT neutre par défaut.
    this.uploadLut(buildCurveLUT({
      master: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]],
    }));
  }

  /** Redimensionne le canvas de rendu (en pixels). */
  setSize(width: number, height: number): void {
    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  private uploadLut(lut: Uint8Array): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut);
    gl.activeTexture(gl.TEXTURE0);
  }

  private ensureLut(grade: Grade): boolean {
    const curves = grade.curves;
    const neutral = curvesAreNeutral(curves);
    if (neutral) return false;
    const key = JSON.stringify(curves);
    if (key !== this.lutCacheKey) {
      this.lutCacheKey = key;
      this.uploadLut(buildCurveLUT(curves));
    }
    return true;
  }

  /** Efface le canvas en noir. */
  clear(): void {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0.02, 0.02, 0.025, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /**
   * Dessine une image complète du programme au temps `time` (secondes).
   * Les clips actifs sont cherchés par comparaison simple ; le nombre de
   * clips est faible, le coût est négligeable devant le rendu.
   */
  drawFrame(project: ProjectSnapshot, time: number, options: RenderFrameOptions = {}): void {
    if (this.disposed) return;
    this.clear();
    const videoTracks = project.tracks.filter((t) => t.kind === 'video');
    // La première piste vidéo est la plus « haute » : on la dessine en dernier.
    for (let i = videoTracks.length - 1; i >= 0; i--) {
      const track = videoTracks[i];
      if (track.hidden) continue;
      for (const clip of track.clips) {
        if (time < clip.start - 1e-6 || time >= clip.start + clip.duration - 1e-6) continue;
        this.drawClip(clip, time - clip.start, track, project, options);
      }
    }
  }

  private drawClip(clip: Clip, localTime: number, track: Track, project: ProjectSnapshot, options: RenderFrameOptions): void {
    const gl = this.gl;

    // --- Source -------------------------------------------------------
    let source: HTMLVideoElement | HTMLImageElement | null = null;
    let srcW = 0;
    let srcH = 0;
    if (clip.kind === 'image') {
      const img = getOrCreateImageElement(clip.mediaName);
      if (!img || !img.complete || !img.naturalWidth) return;
      source = img;
      srcW = img.naturalWidth;
      srcH = img.naturalHeight;
    } else {
      const video = getOrCreateVideoElement(clip.mediaName);
      if (!video || video.readyState < 2 || !video.videoWidth) return;
      source = video;
      srcW = video.videoWidth;
      srcH = video.videoHeight;
    }
    if (!source || !srcW || !srcH) return;

    // --- Opacité : clés > fondus de clip > transitions > opacité fixe -----
    const W = this.canvas.width;
    const H = this.canvas.height;
    let opacity = interpolateKeyframes(
      clip.keyframes.filter((k) => k.property === 'opacity'),
      localTime,
      clip.opacity,
    );
    if (clip.fadeIn > 0 && localTime < clip.fadeIn) opacity *= Math.max(0, localTime / clip.fadeIn);
    if (clip.fadeOut > 0 && localTime > clip.duration - clip.fadeOut) {
      opacity *= Math.max(0, (clip.duration - localTime) / clip.fadeOut);
    }
    if (clip.transitionIn && clip.transitionIn.duration > 0 && localTime < clip.transitionIn.duration) {
      opacity *= Math.max(0, localTime / clip.transitionIn.duration);
    }
    if (clip.transitionOut && clip.transitionOut.duration > 0 && localTime > clip.duration - clip.transitionOut.duration) {
      opacity *= Math.max(0, (clip.duration - localTime) / clip.transitionOut.duration);
    }
    if (opacity <= 0.001) return;

    // --- Transformation (clés puis valeurs fixes) ------------------------
    const kf = (prop: 'x' | 'y' | 'scale' | 'rotation', fallback: number) =>
      interpolateKeyframes(clip.keyframes.filter((k) => k.property === prop), localTime, fallback);
    const tx = kf('x', clip.transform.x);
    const ty = kf('y', clip.transform.y);
    const ts = Math.max(0.01, kf('scale', clip.transform.scale));
    const tr = kf('rotation', clip.transform.rotation);

    // Ajustement « contain » du média dans le cadre du projet.
    const fit = Math.min(W / srcW, H / srcH);
    const quadW = srcW * fit * ts;
    const quadH = srcH * fit * ts;
    const scaleX = quadW / W;
    const scaleY = quadH / H;
    const offsetX = (tx / 100) * 2;
    const offsetY = -(ty / 100) * 2;
    const radians = (-tr * Math.PI) / 180;

    gl.useProgram(this.program);
    gl.viewport(0, 0, W, H);

    // --- Texture ---------------------------------------------------------
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    } catch {
      return; // source pas encore prête (vidéo en cours de chargement)
    }

    gl.uniform2f(this.loc.u_scale, scaleX, scaleY);
    gl.uniform2f(this.loc.u_offset, offsetX, offsetY);
    gl.uniform1f(this.loc.u_rotation, radians);
    gl.uniform1f(this.loc.u_opacity, Math.max(0, Math.min(1, opacity)));

    // --- Étalonnage ------------------------------------------------------
    const bypass = Boolean(options.bypassGrade) || isGradeNeutral(clip.grade);
    const g = clip.grade;
    gl.uniform1f(this.loc.u_passThrough, bypass ? 1 : 0);
    if (!bypass) {
      gl.uniform3f(this.loc.u_lift, g.lift[0], g.lift[1], g.lift[2]);
      gl.uniform3f(this.loc.u_gamma, g.gamma[0], g.gamma[1], g.gamma[2]);
      gl.uniform3f(this.loc.u_gain, g.gain[0], g.gain[1], g.gain[2]);
      gl.uniform1f(this.loc.u_saturation, g.saturation);
      gl.uniform1f(this.loc.u_contrast, g.contrast);
      gl.uniform1f(this.loc.u_temperature, g.temperature);
      const useLut = this.ensureLut(g);
      gl.uniform1f(this.loc.u_useLut, useLut ? 1 : 0);
    } else {
      gl.uniform1f(this.loc.u_useLut, 0);
    }

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    void track;
    void project;
  }

  /** Copie le canvas vers un autre canvas 2D (miniature, comparaison). */
  snapshotInto(target: HTMLCanvasElement): void {
    const ctx = target.getContext('2d');
    if (!ctx) return;
    if (target.width !== this.canvas.width || target.height !== this.canvas.height) {
      target.width = this.canvas.width;
      target.height = this.canvas.height;
    }
    ctx.drawImage(this.canvas, 0, 0);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    try {
      gl.deleteTexture(this.tex);
      gl.deleteTexture(this.lutTex);
      gl.deleteBuffer(this.buffer);
      gl.deleteProgram(this.program);
    } catch { /* ignore */ }
  }
}

/** Indique si le navigateur expose WebGL (écran d'avertissement sinon). */
export function isWebGLAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl') || c.getContext('experimental-webgl'));
  } catch {
    return false;
  }
}
