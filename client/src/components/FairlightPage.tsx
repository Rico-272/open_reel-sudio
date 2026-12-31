import React, { useEffect, useRef } from 'react';
import { useEditor } from '../store/useEditor';
import { audioEngine } from '../engine/AudioEngine';
import { Btn, Pill, SliderField } from './controls';
import { Timeline } from './Timeline';
import { togglePlayback } from './Viewer';
import { IconPlay, IconPause, IconWave } from './Icons';

/** Vumètre vertical dessiné sur canvas (RMS 0..1 → hauteur + couleur). */
function VuMeter({ getLevel, height = 130 }: { getLevel: () => number; height?: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const peak = useRef(0);
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const canvas = ref.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const level = Math.max(0, Math.min(1, getLevel()));
          peak.current = Math.max(level, peak.current * 0.94);
          const w = canvas.width;
          const h = canvas.height;
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = '#0b0e13';
          ctx.fillRect(0, 0, w, h);
          const grad = ctx.createLinearGradient(0, h, 0, 0);
          grad.addColorStop(0, '#22c55e');
          grad.addColorStop(0.7, '#eab308');
          grad.addColorStop(0.92, '#ef4444');
          grad.addColorStop(1, '#ef4444');
          ctx.fillStyle = grad;
          const lh = Math.round(h * level);
          ctx.fillRect(2, h - lh, w - 4, lh);
          const ph = Math.round(h * peak.current);
          ctx.fillStyle = 'rgba(255,255,255,0.85)';
          ctx.fillRect(0, h - ph - 1, w, 2);
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [getLevel]);
  return <canvas ref={ref} width={18} height={height} className="vu-meter" aria-hidden="true" />;
}

/** Échelle dB simplifiée affichée à côté d'un vumètre. */
function VuScale() {
  return (
    <div className="vu-scale" aria-hidden="true">
      <span>0</span>
      <span>-6</span>
      <span>-12</span>
      <span>-24</span>
      <span>-48</span>
    </div>
  );
}

/**
 * Page Fairlight (mixage audio).
 * Timeline audio éditable en haut, puis tranches de console pour chaque piste :
 * fader de volume, panoramique, égaliseur 3 bandes, mute et vumètre temps réel.
 * Les réglages pilotent directement les nœuds Web Audio et sont synchronisés via Yjs.
 */
export function FairlightPage() {
  const snapshot = useEditor((s) => s.snapshot);
  const playing = useEditor((s) => s.playing);
  const tracks = snapshot.tracks;
  const st = useEditor.getState();

  const audioClips = tracks.filter((t) => t.kind === 'audio').reduce((n, t) => n + t.clips.length, 0);
  const totalClips = tracks.reduce((n, t) => n + t.clips.length, 0);

  return (
    <div className="page fairlight-page">
      <div className="fairlight-head">
        <div>
          <div className="panel-title">Fairlight — mixeur multipiste</div>
          <p className="muted small">
            {playing ? 'Lecture en cours : les faders, le panoramique et l’EQ agissent en direct sur le mixage.'
              : 'Appuyez sur Lecture (ou Espace) pour entendre le mixage et animer les vumètres.'}
          </p>
        </div>
        <div className="row gap">
          <Btn variant="primary" onClick={() => void togglePlayback()} title="Lecture / pause (Espace)">
            {playing ? <IconPause size={14} /> : <IconPlay size={14} />} {playing ? 'Pause' : 'Lecture'}
          </Btn>
        </div>
      </div>

      <section className="fairlight-timeline" aria-label="Timeline audio éditable">
        <div className="fairlight-timeline-head">
          <span className="panel-subtitle">Timeline audio — glissez, coupez et déplacez les clips ici même</span>
          <span className="muted small">{tracks.length} piste(s) · {audioClips} clip(s) audio · {totalClips} clip(s) au total</span>
        </div>
        <div className="fairlight-timeline-body">
          <Timeline />
        </div>
      </section>

      {totalClips === 0 && (
        <div className="fairlight-hint">
          <IconWave size={16} />
          <span>Aucun clip sur la timeline pour l’instant : ajoutez des médias depuis la page Montage, puis mixez-les ici.</span>
          <Btn small variant="primary" onClick={() => st.setPage('edit')}>Aller à Montage</Btn>
        </div>
      )}

      <div className="mixer-head">
        <span className="panel-subtitle">Console de mixage</span>
        <span className="muted small">Glisser un fader · double-clic sur un curseur pour recentrer · EQ ±12 dB</span>
      </div>

      <div className="mixer">
        {tracks.map((track, ti) => {
          const tagNum = tracks.slice(0, ti + 1).filter((x) => x.kind === track.kind).length;
          return (
            <div key={track.id} className={`strip ${track.kind} ${track.muted ? 'muted' : ''}`}>
              <div className="strip-head">
                <span className={`track-tag ${track.kind}`}>{track.kind === 'video' ? 'V' : 'A'}{tagNum}</span>
                <span className="strip-name" title={track.name}>{track.name}</span>
              </div>
              <div className="strip-body">
                <div className="strip-fader">
                  <SliderField
                    label="Volume"
                    value={track.volume}
                    min={0}
                    max={2}
                    step={0.01}
                    precision={2}
                    onChange={(v) => st.updateTrack(track.id, { volume: v })}
                  />
                  <SliderField
                    label="Panoramique"
                    value={track.pan}
                    min={-1}
                    max={1}
                    step={0.01}
                    precision={2}
                    suffix={track.pan === 0 ? ' C' : track.pan < 0 ? ' G' : ' D'}
                    onChange={(v) => st.updateTrack(track.id, { pan: v })}
                  />
                  <div className="eq-block">
                    <div className="eq-title">Égaliseur 3 bandes (dB)</div>
                    <SliderField label="Grave 120 Hz" value={track.eq.low} min={-12} max={12} step={0.5} precision={1} suffix=" dB" onChange={(v) => st.updateTrack(track.id, { eq: { ...track.eq, low: v } })} />
                    <SliderField label="Médium 1 kHz" value={track.eq.mid} min={-12} max={12} step={0.5} precision={1} suffix=" dB" onChange={(v) => st.updateTrack(track.id, { eq: { ...track.eq, mid: v } })} />
                    <SliderField label="Aigu 8 kHz" value={track.eq.high} min={-12} max={12} step={0.5} precision={1} suffix=" dB" onChange={(v) => st.updateTrack(track.id, { eq: { ...track.eq, high: v } })} />
                  </div>
                  <div className="strip-actions">
                    <Btn
                      small
                      active={track.muted}
                      variant={track.muted ? 'danger' : 'default'}
                      onClick={() => st.updateTrack(track.id, { muted: !track.muted })}
                      title={track.muted ? 'Réactiver la piste' : 'Couper le son de la piste'}
                    >
                      {track.muted ? 'Muet ✓' : 'Muet'}
                    </Btn>
                    <Btn small onClick={() => st.updateTrack(track.id, { volume: 1, pan: 0, eq: { low: 0, mid: 0, high: 0 }, muted: false })} title="Volume 0 dB, pan centré, EQ plat">
                      Réinitialiser
                    </Btn>
                  </div>
                </div>
                <div className="strip-meter" title="Niveau en dB (vert &lt; -12, jaune &lt; -2, rouge au-delà)">
                  <VuScale />
                  <VuMeter getLevel={() => audioEngine.trackLevel(track.id)} />
                </div>
              </div>
            </div>
          );
        })}

        <div className="strip master">
          <div className="strip-head">
            <Pill tone="info">MASTER</Pill>
          </div>
          <div className="strip-body">
            <div className="strip-fader">
              <p className="muted small">Sortie stéréo du mixage, envoyée vers la sortie audio et vers l’enregistrement (page Livraison).</p>
              <div className="strip-actions">
                <Btn small onClick={() => { for (const t of tracks) st.updateTrack(t.id, { volume: 1, pan: 0, eq: { low: 0, mid: 0, high: 0 }, muted: false }); }}>Réinitialiser toutes les tranches</Btn>
              </div>
            </div>
            <div className="strip-meter" title="Niveau de sortie du bus master">
              <VuScale />
              <VuMeter getLevel={() => audioEngine.masterLevel()} height={180} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default FairlightPage;
