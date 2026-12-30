import React, { useEffect, useRef } from 'react';

/**
 * Roue chromatique WebGL (Lift / Gamma / Gain).
 * Le disque est dessiné par un shader (teinte = angle, saturation = rayon).
 * Le déplacement du curseur ajoute une teinte à somme nulle (elle ne change
 * donc pas la luminance moyenne) aux trois canaux autour d'une valeur neutre.
 */

const WHEEL_VERTEX = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos;
  gl_Position = vec4(a_pos * 2.0 - 1.0, 0.0, 1.0);
}
`;

const WHEEL_FRAGMENT = `
precision highp float;
varying vec2 v_uv;

vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}

void main() {
  vec2 p = (v_uv - 0.5) * 2.0;   // y vers le bas (coordonnées canvas)
  float r = length(p);
  if (r > 1.0) discard;
  float hue = atan(p.y, p.x) / 6.28318530718;
  vec3 c = hsv2rgb(vec3(hue, r, 1.0));
  // Bord légèrement assombri pour la lisibilité.
  c *= mix(0.82, 1.0, smoothstep(1.0, 0.75, r));
  gl_FragColor = vec4(c, 1.0);
}
`;

export type RGB3 = [number, number, number];

interface ColorWheelProps {
  label: string;
  value: RGB3;
  /** Valeur neutre : [0,0,0] pour Lift, [1,1,1] pour Gamma/Gain. */
  base?: RGB3;
  /** Décalage maximal par canal atteignable au bord de la roue. */
  range?: number;
  onChange: (value: RGB3) => void;
  onReset?: () => void;
}

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  return sh;
}

/** Teinte HSV (h 0..1) → vecteur RGB à somme nulle. */
function tintVector(hue: number): RGB3 {
  const h6 = ((hue % 1) + 1) % 1 * 6;
  const i = Math.floor(h6);
  const f = h6 - i;
  let r = 0, g = 0, b = 0;
  switch (i) {
    case 0: r = 1; g = f; break;
    case 1: r = 1 - f; g = 1; break;
    case 2: g = 1; b = f; break;
    case 3: g = 1 - f; b = 1; break;
    case 4: r = f; b = 1; break;
    default: r = 1; b = 1 - f; break;
  }
  const m = (r + g + b) / 3;
  return [r - m, g - m, b - m];
}

/** Retrouve (approximativement) la position du curseur à partir du triplet. */
function vectorToPuck(value: RGB3, base: RGB3, range: number): { x: number; y: number } {
  const d: RGB3 = [value[0] - base[0], value[1] - base[1], value[2] - base[2]];
  const maxAbs = Math.max(Math.abs(d[0]), Math.abs(d[1]), Math.abs(d[2]));
  if (maxAbs < 1e-4) return { x: 0, y: 0 };
  const channel = Math.abs(d[0]) >= Math.abs(d[1]) && Math.abs(d[0]) >= Math.abs(d[2]) ? 0 : Math.abs(d[1]) >= Math.abs(d[2]) ? 1 : 2;
  let hue = channel / 3; // rouge 0, vert 1/3, bleu 2/3
  if (d[channel] < 0) hue += 0.5;
  const radius = Math.min(1, (maxAbs / Math.max(1e-4, range)) * 1.5);
  const angle = hue * Math.PI * 2;
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
}

export function ColorWheel({ label, value, base = [1, 1, 1], range = 0.5, onChange, onReset }: ColorWheelProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', { antialias: true, alpha: true });
    if (!gl) return;
    const vs = compile(gl, gl.VERTEX_SHADER, WHEEL_VERTEX);
    const fs = compile(gl, gl.FRAGMENT_SHADER, WHEEL_FRAGMENT);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return () => {
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.deleteBuffer(buf);
    };
  }, []);

  const applyFromEvent = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const radius = Math.min(rect.width, rect.height) / 2;
    let nx = (clientX - cx) / radius;
    let ny = (clientY - cy) / radius;
    const len = Math.hypot(nx, ny);
    if (len > 1) { nx /= len; ny /= len; }
    const r = Math.min(1, Math.hypot(nx, ny));
    const hue = Math.atan2(ny, nx) / (Math.PI * 2);
    const tint = tintVector(hue);
    const severity = r * range;
    onChange([
      Math.max(-0.5, Math.min(1.5, base[0] + tint[0] * severity)),
      Math.max(-0.5, Math.min(1.5, base[1] + tint[1] * severity)),
      Math.max(-0.5, Math.min(1.5, base[2] + tint[2] * severity)),
    ]);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    dragRef.current = true;
    applyFromEvent(e.clientX, e.clientY);
    const onMove = (ev: PointerEvent) => { if (dragRef.current) applyFromEvent(ev.clientX, ev.clientY); };
    const onUp = () => {
      dragRef.current = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const puck = vectorToPuck(value, base, range);
  const neutral = Math.abs(value[0] - base[0]) + Math.abs(value[1] - base[1]) + Math.abs(value[2] - base[2]) < 1e-4;

  return (
    <div className="color-wheel">
      <div className="wheel-title">
        {label}
        {onReset && !neutral && (
          <button type="button" className="wheel-reset" title="Réinitialiser" onClick={onReset}>↺</button>
        )}
      </div>
      <div className="wheel-wrap">
        <canvas ref={canvasRef} width={160} height={160} className="wheel-canvas" onPointerDown={onPointerDown} />
        <span className="wheel-puck" style={{ left: `${50 + puck.x * 50}%`, top: `${50 + puck.y * 50}%` }} />
      </div>
      <div className="wheel-values">
        {(['R', 'G', 'B'] as const).map((c, i) => (
          <span key={c} className={`wheel-val ${c.toLowerCase()}`}>{c} {(value[i] - base[i] >= 0 ? '+' : '') + (value[i] - base[i]).toFixed(2)}</span>
        ))}
      </div>
    </div>
  );
}
