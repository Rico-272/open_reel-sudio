import React, { useEffect, useRef } from 'react';
import { useEditor } from '../store/useEditor';
import { audioEngine } from '../engine/AudioEngine';
import { Btn, Pill, SliderField } from './controls';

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
  return <canvas ref={ref} width={14} height={height} className="vu-meter" />;
}

/**
 * Page Fairlight (mixage audio).
 * Tranches de console pour chaque piste : fader de volume, panoramique,
 * égaliseur 3 bandes (low shelf 120 Hz, peaking 1 kHz, high shelf 8 kHz),
 * mute et vumètre temps réel. Les réglages pilotent directement les nœuds
 * Web Audio (AudioEngine.applyTrackParams) et sont synchronisés via Yjs.
 */
export function FairlightPage() {
  const snapshot = useEditor((s) => s.snapshot);
  const playing = useEditor((s) => s.playing);
  const tracks = snapshot.tracks;
  const st = useEditor.getState();

  const hasAudioMaterial = tracks.some((t) => t.clips.length > 0);

  return (
    <div className="page fairlight-page">
      <div className="fairlight-head">
        <div>
          <div className="panel-title">Fairlight — mixeur multipiste</div>
          <p className="muted small">
            {playing ? 'Lecture en cours : les faders, le panoramique et l’EQ agissent en direct sur le mixage.'
              : 'Appuyez sur Espace (ou Lecture dans Montage) pour entendre le mixage et animer les vumètres.'}
          </p>
        </div>
        <div className="row gap">
          <Btn variant="primary" onClick={() => void import('../store/useEditor').then((m) => import('./Viewer').then((v) => v.togglePlayback()))}>
            {playing ? '⏸ Pause' : '▶ Lecture'}
          </Btn>
        </div>
      </div>

      {!hasAudioMaterial && (
        <p className="muted pad-s">Aucune piste ne contient encore de clip. Ajoutez des médias dans la page Montage pour mixer.</p>
      )}

      <div className="mixer">
        {tracks.map((track) => (
          <div key={track.id} className={`strip ${track.kind} ${track.muted ? 'muted' : ''}`}>
            <div className="strip-head">
              <span className={`track-dot ${track.kind}`} />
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
                  label="Pan"
                  value={track.pan}
                  min={-1}
                  max={1}
                  step={0.01}
                  precision={2}
                  suffix={track.pan === 0 ? ' C' : track.pan < 0 ? ' G' : ' D'}
                  onChange={(v) => st.updateTrack(track.id, { pan: v })}
                />
                <div className="eq-block">
                  <div className="eq-title">EQ 3 bandes (dB)</div>
                  <SliderField label="Low 120 Hz" value={track.eq.low} min={-12} max={12} step={0.5} precision={1} suffix=" dB" onChange={(v) => st.updateTrack(track.id, { eq: { ...track.eq, low: v } })} />
                  <SliderField label="Mid 1 kHz" value={track.eq.mid} min={-12} max={12} step={0.5} precision={1} suffix=" dB" onChange={(v) => st.updateTrack(track.id, { eq: { ...track.eq, mid: v } })} />
                  <SliderField label="High 8 kHz" value={track.eq.high} min={-12} max={12} step={0.5} precision={1} suffix=" dB" onChange={(v) => st.updateTrack(track.id, { eq: { ...track.eq, high: v } })} />
                </div>
                <div className="strip-actions">
                  <Btn small active={track.muted} variant={track.muted ? 'danger' : 'default'} onClick={() => st.updateTrack(track.id, { muted: !track.muted })}>
                    {track.muted ? 'Muet' : 'Mute'}
                  </Btn>
                  <Btn small onClick={() => st.updateTrack(track.id, { volume: 1, pan: 0, eq: { low: 0, mid: 0, high: 0 }, muted: false })}>Reset</Btn>
                </div>
              </div>
              <div className="strip-meter">
                <VuMeter getLevel={() => audioEngine.trackLevel(track.id)} />
              </div>
            </div>
          </div>
        ))}

        <div className="strip master">
          <div className="strip-head">
            <Pill tone="info">MASTER</Pill>
          </div>
          <div className="strip-body">
            <div className="strip-fader">
              <p className="muted small">Sortie stéréo du mixage, envoyée vers la sortie audio et vers l’enregistrement (page Deliver).</p>
              <div className="strip-actions">
                <Btn small onClick={() => { for (const t of tracks) st.updateTrack(t.id, { volume: 1, pan: 0, eq: { low: 0, mid: 0, high: 0 }, muted: false }); }}>Réinitialiser toutes les tranches</Btn>
              </div>
            </div>
            <div className="strip-meter">
              <VuMeter getLevel={() => audioEngine.masterLevel()} height={180} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
