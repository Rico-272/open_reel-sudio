import React, { useEffect, useRef, useState } from 'react';
import { useEditor } from '../store/useEditor';
import { FrameRenderer } from '../engine/WebGLRenderer';
import { audioEngine } from '../engine/AudioEngine';
import {
  canRecordMp4Directly,
  recordTimeline,
  remuxWebm,
  transcodeToMp4,
} from '../engine/exporter';
import { missingMediaNames } from '../engine/mediaLibrary';
import {
  buildDRP,
  generateEDL,
  generateFCPXML,
  projectDuration,
} from '../utils/resolveParser';
import { downloadBlob, downloadText, formatBytes, formatDuration, sanitizeFilename } from '../utils/format';
import { Btn, Pill, SliderField } from './controls';

type Stage = 'idle' | 'recording' | 'transcoding' | 'done' | 'error';

/**
 * Page Deliver (livraison).
 *  - Rendu vidéo 100 % local : le canvas WebGL et le flux audio master sont
 *    capturés par MediaRecorder puis, pour le MP4, réencodés en H.264/AAC par
 *    ffmpeg.wasm dans le navigateur.
 *  - Export de la timeline pour DaVinci Resolve : FCPXML, EDL, paquet .drp
 *    OpenReel (ZIP) et JSON complet.
 */
export function DeliverPage() {
  const snapshot = useEditor((s) => s.snapshot);
  const duration = useEditor((s) => s.duration);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<FrameRenderer | null>(null);
  const cancelRef = useRef(false);

  const [target, setTarget] = useState<'mp4' | 'webm'>('mp4');
  const [crf, setCrf] = useState(23);
  const [stage, setStage] = useState<Stage>('idle');
  const [progress, setProgress] = useState(0);
  const [logs, setLogs] = useState<string[]>([]);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [resultName, setResultName] = useState('');
  const [resultSize, setResultSize] = useState(0);

  const pushLog = (line: string) => setLogs((prev) => [...prev.slice(-160), line]);
  const missing = missingMediaNames(snapshot.media);
  const baseName = sanitizeFilename(snapshot.meta.name || 'openreel');

  // Moniteur de rendu (même pipeline WebGL que la timeline).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      rendererRef.current = new FrameRenderer(canvas);
    } catch (err) {
      pushLog(`WebGL indisponible : ${(err as Error).message}`);
    }
    return () => {
      rendererRef.current?.dispose();
      rendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    const ratio = (snapshot.meta.height || 1080) / (snapshot.meta.width || 1920);
    rendererRef.current?.setSize(1280, Math.round(1280 * ratio));
  }, [snapshot.meta.width, snapshot.meta.height]);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const r = rendererRef.current;
      if (r) {
        const st = useEditor.getState();
        const t = audioEngine.isPlaying ? audioEngine.currentTime() : st.playhead;
        r.drawFrame(st.snapshot, t);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      if (audioEngine.isPlaying) {
        audioEngine.pause();
        useEditor.getState().setPlaying(false);
      }
    };
  }, []);

  const startExport = async () => {
    const st = useEditor.getState();
    const snap = st.snapshot;
    const dur = projectDuration(snap);
    if (dur <= 0.05) {
      setStage('error');
      setLogs(['La timeline est vide : ajoutez des clips avant d’exporter.']);
      return;
    }
    if (missing.length > 0 && !window.confirm(`${missing.length} média(s) ne sont pas chargés localement (${missing.slice(0, 3).join(', ')}…). Ils seront ignorés au rendu. Continuer ?`)) {
      return;
    }
    cancelRef.current = false;
    setResultUrl(null);
    setProgress(0);
    setLogs([]);
    setStage('recording');
    pushLog(`Rendu temps réel de ${formatDuration(dur)} à ${snap.meta.fps} i/s…`);
    try {
      const canvas = canvasRef.current;
      if (!canvas) throw new Error('Canvas de rendu introuvable.');
      await audioEngine.play(snap, 0);
      const audioStream = audioEngine.getRecordingStream();
      const rec = await recordTimeline({
        canvas,
        audioStream,
        duration: dur,
        fps: snap.meta.fps,
        onProgress: (elapsed, total) => setProgress(total > 0 ? Math.min(1, elapsed / total) : 0),
        shouldStop: () => cancelRef.current,
      });
      audioEngine.pause();
      st.setPlaying(false);
      st.setPlayhead(0);
      pushLog(`Enregistrement brut terminé : ${formatBytes(rec.blob.size)} · ${rec.mimeType}`);

      let finalBlob = rec.blob;
      let ext = 'webm';

      if (target === 'mp4') {
        setStage('transcoding');
        setProgress(0);
        pushLog('Encodage MP4 H.264/AAC avec ffmpeg.wasm (premier chargement : quelques Mo depuis unpkg)…');
        try {
          finalBlob = await transcodeToMp4(rec.blob, {
            crf,
            onLog: (line) => { if (line.trim()) pushLog(line.slice(0, 400)); },
            onProgress: (ratio) => setProgress(ratio),
          });
          ext = 'mp4';
          pushLog(`MP4 prêt : ${formatBytes(finalBlob.size)}`);
        } catch (err) {
          pushLog(`⚠ ffmpeg.wasm a échoué (${(err as Error).message}). Le WebM enregistré est conservé.`);
          finalBlob = rec.blob;
          ext = 'webm';
        }
      } else {
        setStage('transcoding');
        pushLog('Remux WebM sans réencodage via ffmpeg.wasm…');
        try {
          finalBlob = await remuxWebm(rec.blob, {
            onLog: (line) => { if (line.trim()) pushLog(line.slice(0, 400)); },
            onProgress: (ratio) => setProgress(ratio),
          });
          pushLog(`WebM optimisé : ${formatBytes(finalBlob.size)}`);
        } catch (err) {
          pushLog(`⚠ ffmpeg.wasm indisponible (${(err as Error).message}). Le WebM brut est conservé.`);
        }
        ext = 'webm';
      }

      const filename = `${baseName}.${ext}`;
      const url = URL.createObjectURL(finalBlob);
      setResultUrl(url);
      setResultName(filename);
      setResultSize(finalBlob.size);
      downloadBlob(finalBlob, filename);
      setProgress(1);
      setStage('done');
      pushLog(`Export terminé : ${filename} (${formatBytes(finalBlob.size)}). Le téléchargement a démarré.`);
    } catch (err) {
      audioEngine.pause();
      useEditor.getState().setPlaying(false);
      setStage('error');
      pushLog(`Erreur d’export : ${(err as Error).message}`);
    }
  };

  /* ---------------- Exports de timeline ---------------- */

  const exportFcpxml = () => {
    const xml = generateFCPXML(useEditor.getState().snapshot);
    downloadText(xml, `${baseName}.fcpxml`, 'application/xml');
    pushLog('FCPXML 1.10 exporté. Dans Resolve : Fichier → Importer → Timeline → choisir le .fcpxml.');
  };
  const exportEdl = () => {
    const edl = generateEDL(useEditor.getState().snapshot);
    downloadText(edl, `${baseName}.edl`, 'text/plain');
    pushLog('EDL CMX3600 exporté. Dans Resolve : Fichier → Importer → Timeline → choisir le .edl.');
  };
  const exportDrp = () => {
    const bytes = buildDRP(useEditor.getState().snapshot);
    const copy = bytes.slice();
    downloadBlob(new Blob([copy.buffer as ArrayBuffer], { type: 'application/zip' }), `${baseName}.openreel.drp`);
    pushLog('Paquet .openreel.drp exporté (ZIP : project.json + Timeline.fcpxml + Timeline.edl). Archive ZIP standard : le FCPXML qu’elle contient s’importe dans Resolve ; ce n’est pas un projet natif Resolve.');
  };
  const exportJson = () => {
    downloadText(JSON.stringify(useEditor.getState().snapshot, null, 2), `${baseName}.openreel.json`, 'application/json');
    pushLog('Projet JSON OpenReel exporté (étalonnage, courbes, images clés, pistes).');
  };

  const busy = stage === 'recording' || stage === 'transcoding';

  return (
    <div className="page deliver-page">
      <div className="deliver-left">
        <div className="panel-title">Sortie</div>
        <div className="deliver-monitor">
          <canvas ref={canvasRef} className="deliver-canvas" />
        </div>
        <div className="deliver-info">
          <div><span className="muted">Durée</span> {formatDuration(duration)}</div>
          <div><span className="muted">Format</span> {snapshot.meta.width}×{snapshot.meta.height} · {snapshot.meta.fps} i/s</div>
          <div><span className="muted">Pistes</span> {snapshot.tracks.filter((t) => t.kind === 'video').length} vidéo · {snapshot.tracks.filter((t) => t.kind === 'audio').length} audio</div>
          <div><span className="muted">Clips</span> {snapshot.tracks.reduce((n, t) => n + t.clips.length, 0)}</div>
        </div>
        {missing.length > 0 && (
          <div className="feedback warn">
            ⚠ {missing.length} média(s) local(aux) manquant(s) : {missing.slice(0, 4).join(', ')}{missing.length > 4 ? '…' : ''}. Ils ne seront pas rendus. Reliez-les dans la page Média.
          </div>
        )}
      </div>

      <div className="deliver-right">
        <div className="deliver-card">
          <div className="panel-title">Rendu vidéo (dans le navigateur)</div>
          <div className="format-choice">
            <label className={`format-option ${target === 'mp4' ? 'active' : ''}`}>
              <input type="radio" name="target" checked={target === 'mp4'} onChange={() => setTarget('mp4')} />
              <div>
                <strong>MP4 · H.264 / AAC</strong>
                <div className="muted small">
                  Enregistrement WebM puis réencodage ffmpeg.wasm (libx264). Compatible partout, plus lent.
                  {canRecordMp4Directly() ? ' Votre navigateur sait aussi produire du MP4 nativement.' : ''}
                </div>
              </div>
            </label>
            <label className={`format-option ${target === 'webm' ? 'active' : ''}`}>
              <input type="radio" name="target" checked={target === 'webm'} onChange={() => setTarget('webm')} />
              <div>
                <strong>WebM · VP9 / Opus</strong>
                <div className="muted small">Enregistrement direct du canvas et du mixage audio, puis remux léger par ffmpeg.wasm.</div>
              </div>
            </label>
          </div>
          {target === 'mp4' && (
            <SliderField label="Qualité H.264 (CRF — plus bas = meilleur)" value={crf} min={16} max={34} step={1} precision={0} onChange={setCrf} />
          )}

          <div className="row gap wrap deliver-actions">
            <Btn variant="primary" disabled={busy} onClick={() => void startExport()}>
              {stage === 'recording' ? '● Enregistrement en cours…' : stage === 'transcoding' ? '⏳ Encodage ffmpeg.wasm…' : '⬇ Exporter la vidéo'}
            </Btn>
            {busy && <Btn variant="danger" onClick={() => { cancelRef.current = true; pushLog('Arrêt demandé…'); }}>Arrêter</Btn>}
            {resultUrl && stage === 'done' && (
              <a className="btn small" href={resultUrl} download={resultName}>Retélécharger {resultName} ({formatBytes(resultSize)})</a>
            )}
          </div>

          {(busy || stage === 'done') && (
            <div className="progress-wrap">
              <div className="progress-bar"><div className="progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} /></div>
              <span className="muted small">{Math.round(progress * 100)} %</span>
            </div>
          )}
          <p className="muted small">
            L’enregistrement se fait en temps réel (une vidéo de 2 min prend 2 min) : le canvas et le mixage audio sont capturés pendant la lecture, puis ffmpeg.wasm convertit le fichier.
          </p>
        </div>

        <div className="deliver-card">
          <div className="panel-title">Timeline pour DaVinci Resolve</div>
          <div className="row gap wrap">
            <Btn onClick={exportFcpxml}>Exporter FCPXML (.fcpxml)</Btn>
            <Btn onClick={exportEdl}>Exporter EDL (.edl)</Btn>
            <Btn onClick={exportDrp}>Exporter le paquet .drp OpenReel</Btn>
            <Btn onClick={exportJson}>Exporter le projet JSON</Btn>
          </div>
          <p className="muted small">
            Aller-retour : Resolve → Fichier → Exporter → Timeline → FCPXML (ou EDL) → importer ici (page Média) → monter → réexporter FCPXML → Resolve → Fichier → Importer → Timeline.
            Le FCPXML transporte coupes, pistes, positions, durées, fondus ; l’étalonnage complet, les courbes et images clés restent dans le JSON / paquet OpenReel.
          </p>
          <p className="muted small">
            Limite assumée : le .drp natif de Resolve est un binaire propriétaire non documenté. OpenReel lit les .drp qui sont des ZIP (et les archives de timelines XML), et exporte un ZIP .openreel.drp contenant le FCPXML importable dans Resolve — pas un projet natif Resolve.
          </p>
        </div>

        <div className="deliver-card">
          <div className="panel-title">Journal <Pill tone={stage === 'error' ? 'error' : stage === 'done' ? 'ok' : 'neutral'}>{stage}</Pill></div>
          <pre className="log-box">{logs.length ? logs.join('\n') : 'Aucune opération pour l’instant.'}</pre>
        </div>
      </div>
    </div>
  );
}
