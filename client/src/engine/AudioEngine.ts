/**
 * Moteur audio + transport (Web Audio API).
 * -----------------------------------------
 * Chaîne par piste (page Fairlight) :
 *   [éléments médias] → gain de clip → gain de piste → panoramique →
 *   EQ 3 bandes (low shelf 120 Hz, peaking 1 kHz, high shelf 8 kHz) →
 *   analyseur (vumètre) → master → sortie + destination d'enregistrement.
 *
 * Transport :
 *   - l'horloge maître est AudioContext.currentTime (échantillonnée, sans
 *     dérive), pas performance.now() ;
 *   - chaque image (requestAnimationFrame), les éléments <video>/<audio>
 *     actifs sont lancés, recalés s'ils dérivent de plus de 0,3 s, et les
 *     clips inactifs sont mis en pause ;
 *   - le gain de chaque clip applique volume, fondus et images clés.
 */
import type { Clip, ProjectSnapshot, Track } from '../types/project';
import { clamp, interpolateKeyframes } from '../utils/format';
import { snapshotDuration } from '../collab/doc';
import { getMediaElementForAudio } from './mediaLibrary';

interface Chain {
  input: GainNode;
  panner: StereoPannerNode;
  low: BiquadFilterNode;
  mid: BiquadFilterNode;
  high: BiquadFilterNode;
  analyser: AnalyserNode;
}

const FADE_TIME = 0.02;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private masterAnalyser: AnalyserNode | null = null;
  private streamDest: MediaStreamAudioDestinationNode | null = null;
  private chains = new Map<string, Chain>();
  private sources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
  private clipGains = new Map<string, GainNode>();
  private snapshot: ProjectSnapshot | null = null;
  private playing = false;
  private startCtxTime = 0;
  private startTimeline = 0;
  private lastTime = 0;
  private rafId = 0;
  private levelBuf: Float32Array = new Float32Array(512);

  onTime: ((time: number) => void) | null = null;
  onEnded: (() => void) | null = null;
  onPlayingChange: ((playing: boolean) => void) | null = null;

  /* ------------------------------------------------------------------ */
  /* Contexte                                                            */
  /* ------------------------------------------------------------------ */

  async ensureContext(): Promise<AudioContext> {
    if (!this.ctx) {
      const Ctor: typeof AudioContext =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctor({ latencyHint: 'interactive' });
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = 1;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      master.connect(analyser);
      analyser.connect(ctx.destination);
      this.master = master;
      this.masterAnalyser = analyser;
      // Flux stéréo pour l'enregistrement (page Deliver).
      const dest = ctx.createMediaStreamDestination();
      master.connect(dest);
      this.streamDest = dest;
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    return this.ctx;
  }

  get context(): AudioContext | null {
    return this.ctx;
  }

  /** Flux audio du mixage (à combiner avec captureStream du canvas). */
  getRecordingStream(): MediaStream | null {
    return this.streamDest ? this.streamDest.stream : null;
  }

  /* ------------------------------------------------------------------ */
  /* Graphe                                                              */
  /* ------------------------------------------------------------------ */

  private ensureChain(track: Track): Chain | null {
    const ctx = this.ctx;
    if (!ctx || !this.master) return null;
    let ch = this.chains.get(track.id);
    if (!ch) {
      const input = ctx.createGain();
      const panner = ctx.createStereoPanner();
      const low = ctx.createBiquadFilter();
      low.type = 'lowshelf';
      low.frequency.value = 120;
      const mid = ctx.createBiquadFilter();
      mid.type = 'peaking';
      mid.frequency.value = 1000;
      mid.Q.value = 1;
      const high = ctx.createBiquadFilter();
      high.type = 'highshelf';
      high.frequency.value = 8000;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      input.connect(panner);
      panner.connect(low);
      low.connect(mid);
      mid.connect(high);
      high.connect(analyser);
      analyser.connect(this.master);
      ch = { input, panner, low, mid, high, analyser };
      this.chains.set(track.id, ch);
    }
    return ch;
  }

  private allClips(snapshot: ProjectSnapshot): Array<{ clip: Clip; track: Track }> {
    const out: Array<{ clip: Clip; track: Track }> = [];
    for (const track of snapshot.tracks) for (const clip of track.clips) out.push({ clip, track });
    return out;
  }

  /** (Re)construit les connexions : sources → gains de clips → tranches de pistes. */
  private rebuildRouting(snapshot: ProjectSnapshot): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const entries = this.allClips(snapshot);

    // Déconnecte les anciens gains de clips.
    for (const g of this.clipGains.values()) {
      try { g.disconnect(); } catch { /* ignore */ }
    }
    this.clipGains.clear();

    // Déconnecte les anciennes sorties des sources.
    const sourceByElement = new Map<HTMLMediaElement, MediaElementAudioSourceNode>();
    for (const { clip } of entries) {
      if (clip.kind === 'image') continue;
      const el = getMediaElementForAudio(clip.mediaName, clip.kind);
      if (!el) continue;
      let src = this.sources.get(el);
      if (!src) {
        try {
          src = ctx.createMediaElementSource(el);
          this.sources.set(el, src);
        } catch (err) {
          console.warn('[audio] createMediaElementSource impossible pour', clip.mediaName, err);
          continue;
        }
      }
      el.volume = 1;
      el.muted = false;
      sourceByElement.set(el, src);
    }
    for (const src of sourceByElement.values()) {
      try { src.disconnect(); } catch { /* ignore */ }
    }

    for (const { clip, track } of entries) {
      if (clip.kind === 'image') continue;
      const chain = this.ensureChain(track);
      if (!chain) continue;
      const el = getMediaElementForAudio(clip.mediaName, clip.kind);
      if (!el) continue;
      const src = sourceByElement.get(el);
      if (!src) continue;

      const gain = ctx.createGain();
      gain.gain.value = 0; // activé par applyEnvelopes
      src.connect(gain);
      gain.connect(chain.input);
      this.clipGains.set(clip.id, gain);
    }
    this.applyTrackParams(snapshot);
  }

  /** Applique volume / pan / EQ des tranches (appelé à chaque changement du document). */
  applyTrackParams(snapshot: ProjectSnapshot): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const track of snapshot.tracks) {
      const ch = this.ensureChain(track);
      if (!ch) continue;
      const target = track.muted ? 0 : clamp(track.volume, 0, 4);
      ch.input.gain.setTargetAtTime(target, now, FADE_TIME);
      ch.panner.pan.setTargetAtTime(clamp(track.pan, -1, 1), now, FADE_TIME);
      ch.low.gain.setTargetAtTime(clamp(track.eq.low, -24, 24), now, FADE_TIME);
      ch.mid.gain.setTargetAtTime(clamp(track.eq.mid, -24, 24), now, FADE_TIME);
      ch.high.gain.setTargetAtTime(clamp(track.eq.high, -24, 24), now, FADE_TIME);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Enveloppes de clips                                                 */
  /* ------------------------------------------------------------------ */

  private applyEnvelopes(snapshot: ProjectSnapshot, time: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const track of snapshot.tracks) {
      for (const clip of track.clips) {
        const g = this.clipGains.get(clip.id);
        if (!g) continue;
        const local = time - clip.start;
        if (local < 0 || local >= clip.duration) {
          g.gain.setTargetAtTime(0, now, 0.01);
          continue;
        }
        let v = clip.volume;
        if (clip.fadeIn > 0 && local < clip.fadeIn) v *= local / clip.fadeIn;
        if (clip.fadeOut > 0 && local > clip.duration - clip.fadeOut) v *= (clip.duration - local) / clip.fadeOut;
        const kf = clip.keyframes.filter((k) => k.property === 'volume');
        v *= interpolateKeyframes(kf, local, 1);
        g.gain.setTargetAtTime(clamp(v, 0, 4), now, FADE_TIME);
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Transport                                                           */
  /* ------------------------------------------------------------------ */

  /** Place (ou met à jour) le document courant ; à appeler quand le snapshot change. */
  setSnapshot(snapshot: ProjectSnapshot): void {
    const changed = !this.snapshot || this.snapshot !== snapshot;
    this.snapshot = snapshot;
    if (!changed || !this.ctx) return;
    if (this.playing) {
      this.rebuildRouting(snapshot);
      this.syncActiveElements(snapshot, this.currentTime());
    } else {
      this.applyTrackParams(snapshot);
    }
  }

  /** Met les éléments en pause et cale leur temps source (prévisualisation à l'arrêt). */
  scrub(snapshot: ProjectSnapshot, time: number): void {
    for (const track of snapshot.tracks) {
      for (const clip of track.clips) {
        if (clip.kind === 'image') continue;
        const el = getMediaElementForAudio(clip.mediaName, clip.kind);
        if (!el) continue;
        const local = time - clip.start;
        if (local >= 0 && local < clip.duration) {
          const expected = clip.inPoint + local * clip.speed;
          if (!el.paused) el.pause();
          if (Math.abs(el.currentTime - expected) > 0.05) {
            try { el.currentTime = Math.max(0, expected); } catch { /* ignore */ }
          }
        } else if (!el.paused) {
          el.pause();
        }
      }
    }
  }

  private syncActiveElements(snapshot: ProjectSnapshot, time: number): void {
    for (const track of snapshot.tracks) {
      for (const clip of track.clips) {
        if (clip.kind === 'image') continue;
        const el = getMediaElementForAudio(clip.mediaName, clip.kind);
        if (!el) continue;
        const local = time - clip.start;
        const active = local >= 0 && local < clip.duration;
        if (active) {
          const expected = Math.max(0, clip.inPoint + local * clip.speed);
          if (el.paused) {
            if (Math.abs(el.currentTime - expected) > 0.08) {
              try { el.currentTime = expected; } catch { /* ignore */ }
            }
            void el.play().catch(() => { /* autoplay bloqué ou source absente */ });
          } else if (Math.abs(el.currentTime - expected) > 0.3) {
            try { el.currentTime = expected; } catch { /* ignore */ }
          }
        } else if (!el.paused) {
          el.pause();
        }
      }
    }
  }

  currentTime(): number {
    if (this.playing && this.ctx) {
      return this.startTimeline + (this.ctx.currentTime - this.startCtxTime);
    }
    return this.lastTime;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  /** Démarre la lecture depuis `fromTime` (secondes). */
  async play(snapshot: ProjectSnapshot, fromTime: number): Promise<void> {
    const ctx = await this.ensureContext();
    this.snapshot = snapshot;
    this.rebuildRouting(snapshot);
    this.startTimeline = Math.max(0, fromTime);
    this.startCtxTime = ctx.currentTime;
    this.lastTime = this.startTimeline;
    this.playing = true;
    this.setCallbacksFired(true);
    this.syncActiveElements(snapshot, this.startTimeline);
    this.applyEnvelopes(snapshot, this.startTimeline);
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.tick);
  }

  pause(): void {
    if (!this.playing) return;
    this.lastTime = this.currentTime();
    this.playing = false;
    cancelAnimationFrame(this.rafId);
    this.setCallbacksFired(false);
    if (this.snapshot) {
      for (const track of this.snapshot.tracks) {
        for (const clip of track.clips) {
          if (clip.kind === 'image') continue;
          const el = getMediaElementForAudio(clip.mediaName, clip.kind);
          if (el && !el.paused) el.pause();
        }
      }
    }
  }

  seek(snapshot: ProjectSnapshot, time: number): void {
    const t = Math.max(0, time);
    this.lastTime = t;
    if (this.playing && this.ctx) {
      this.startTimeline = t;
      this.startCtxTime = this.ctx.currentTime;
      this.syncActiveElements(snapshot, t);
      this.applyEnvelopes(snapshot, t);
    } else {
      this.scrub(snapshot, t);
    }
  }

  private setCallbacksFired(playing: boolean): void {
    this.onPlayingChange?.(playing);
  }

  private tick = (): void => {
    if (!this.playing || !this.ctx || !this.snapshot) return;
    const t = this.currentTime();
    this.lastTime = t;
    const total = Math.max(snapshotDuration(this.snapshot), 0.001);
    if (t >= total) {
      this.lastTime = total;
      this.pause();
      this.onTime?.(total);
      this.onEnded?.();
      return;
    }
    this.applyEnvelopes(this.snapshot, t);
    this.syncActiveElements(this.snapshot, t);
    this.onTime?.(t);
    this.rafId = requestAnimationFrame(this.tick);
  };

  /* ------------------------------------------------------------------ */
  /* Vumètres                                                            */
  /* ------------------------------------------------------------------ */

  private rms(analyser: AnalyserNode | null): number {
    if (!analyser) return 0;
    const buf = this.levelBuf;
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    return Math.sqrt(sum / buf.length);
  }

  /** Niveau RMS 0..1 d'une piste (pour les vumètres Fairlight). */
  trackLevel(trackId: string): number {
    const ch = this.chains.get(trackId);
    return ch ? Math.min(1, this.rms(ch.analyser) * 2.2) : 0;
  }

  masterLevel(): number {
    return Math.min(1, this.rms(this.masterAnalyser) * 2.2);
  }
}

/** Instance partagée par les pages Edit, Color, Fairlight et Deliver. */
export const audioEngine = new AudioEngine();
