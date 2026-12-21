"use client";

import { useRef, useState } from "react";
import { useChat } from "./ChatProvider";
import type { ChatTurn } from "./ChatProvider";
import { extractVideoFrame, FrameExtractError, type ExtractedFrame } from "./video-frame";

const LABEL: Record<ChatTurn["status"], string> = {
  sending: "Enviando",
  queued: "En cola",
  in_progress: "Generando",
  completed: "Resultado listo",
  failed: "Sin resultado",
  timeout: "Sigue pendiente",
  uncertain: "Envío incierto",
};

const SAFE_FILE = /^\/api\/history\/file\?id=[\w-]+$/;
const SAFE_STREAM = /^\/api\/video\/source\?(?:id|ticket)=[^\s"'<>]+$/;
const SAFE_HTTP = /^https?:\/\//i;
const ACTIVE = new Set(["sending", "queued", "in_progress"]);

export type FrameMeta = { width: number; height: number };
export type FrameActionHandler = (turn: ChatTurn, frame: File, meta: FrameMeta) => string | null;
export type ExtractFrameHandler = (
  turn: ChatTurn,
  at: "first" | "last",
  frame: File,
  meta: FrameMeta,
) => string | null;

type Props = {
  turn: ChatTurn;
  onContinue?: FrameActionHandler;
  onExtractFrame?: ExtractFrameHandler;
  beforeExtract?: (at: "first" | "last") => string | null;
};

function isSafeSource(value: string): boolean {
  return SAFE_STREAM.test(value) || SAFE_FILE.test(value) || SAFE_HTTP.test(value);
}

export default function RefineFrame({ turn, onContinue, onExtractFrame, beforeExtract }: Props) {
  const { consult } = useChat();
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const label =
    turn.status === "in_progress" ? (turn.kind === "video" ? "Generando vídeo" : "Generando imagen") : LABEL[turn.status];
  const url = turn.resultUrl ?? "";
  const streamUrl = turn.streamUrl && isSafeSource(turn.streamUrl) ? turn.streamUrl : "";
  const directSrc = isSafeSource(url) ? url : "";
  // La reproducción conserva la fuente directa original y solo cae al proxy
  // same-origin si falla; el proxy se reserva para extraer fotogramas por Canvas.
  const primarySrc = directSrc || streamUrl;
  const [fallbackTried, setFallbackTried] = useState(false);
  const mediaSrc = fallbackTried && streamUrl && primarySrc !== streamUrl ? streamUrl : primarySrc;
  const [busy, setBusy] = useState<"continue" | "first" | "last" | "download" | null>(null);
  const [actionError, setActionError] = useState("");
  const [actionNote, setActionNote] = useState("");
  const busyRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const usable = SAFE_FILE.test(url) || SAFE_HTTP.test(url) || Boolean(streamUrl);
  const openable = SAFE_HTTP.test(url) || SAFE_FILE.test(url) || Boolean(streamUrl);
  const saved = SAFE_FILE.test(url);
  const isActive = ACTIVE.has(turn.status);
  const ratio = /^\d+:\d+$/.test(turn.ratio) ? turn.ratio.replace(":", " / ") : "16 / 9";

  const extractFromSources = async (at: "first" | "last" | number): Promise<ExtractedFrame> => {
    const candidates: string[] = [];
    for (const value of [streamUrl, mediaSrc, url]) {
      if (value && isSafeSource(value) && !candidates.includes(value)) candidates.push(value);
    }
    let lastError: unknown;
    for (const candidate of candidates) {
      try {
        return await extractVideoFrame(candidate, at);
      } catch (error) {
        lastError = error;
        if (!(error instanceof FrameExtractError)) throw error;
      }
    }
    throw lastError instanceof FrameExtractError
      ? lastError
      : new FrameExtractError("No se pudo extraer el fotograma de este vídeo.");
  };

  const runAction = async (kind: "continue" | "first" | "last" | "download") => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(kind);
    setActionError("");
    setActionNote("");
    try {
      if (kind === "last" && beforeExtract) {
        const problem = beforeExtract("last");
        if (problem) {
          setActionError(problem);
          return;
        }
      }
      let at: "first" | "last" | number;
      if (kind === "first") at = "first";
      else if (kind === "last" || kind === "continue") at = "last";
      else {
        const current = videoRef.current?.currentTime;
        at = typeof current === "number" && Number.isFinite(current) ? Math.max(0, current) : 0;
      }
      const extracted = await extractFromSources(at);
      if (kind === "download") {
        const href = URL.createObjectURL(extracted.file);
        const anchor = document.createElement("a");
        anchor.href = href;
        anchor.download = extracted.file.name || "fotograma.jpg";
        anchor.rel = "noopener";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(href), 1000);
        setActionNote("Fotograma descargado como JPEG.");
        return;
      }
      const meta: FrameMeta = { width: extracted.width, height: extracted.height };
      if (kind === "continue") {
        const problem = onContinue ? onContinue(turn, extracted.file, meta) : "No se puede continuar este vídeo en esta vista.";
        if (problem) setActionError(problem);
        else setActionNote("Último fotograma cargado como fotograma inicial.");
        return;
      }
      const problem = onExtractFrame
        ? onExtractFrame(turn, kind === "first" ? "first" : "last", extracted.file, meta)
        : "No se puede cargar el fotograma en esta vista.";
      if (problem) setActionError(problem);
      else setActionNote(kind === "first" ? "Fotograma inicial cargado en el compositor." : "Fotograma final cargado en el compositor.");
    } catch (error) {
      setActionError(
        error instanceof FrameExtractError
          ? error.message
          : "No se pudo extraer el fotograma de este vídeo.",
      );
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  if (turn.status === "completed" && usable && !failed) {
    return (
      <div className={"refine-result" + (loaded ? " is-loaded" : "")}>
        {turn.kind === "video" ? (
          <video
            ref={videoRef}
            className="refine-media"
            src={mediaSrc}
            controls
            preload="metadata"
            playsInline
            aria-label="Vídeo generado"
            onLoadedData={() => setLoaded(true)}
            onError={() => {
              const alternate = primarySrc === directSrc ? streamUrl : directSrc;
              if (!fallbackTried && alternate && alternate !== mediaSrc) {
                setFallbackTried(true);
                return;
              }
              setFailed(true);
            }}
          />
        ) : (
          <img
            className="refine-media"
            src={url}
            alt={`Imagen generada: ${turn.prompt}`}
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
          />
        )}
        <div className="refine-result-foot">
          <span className={"refine-chip" + (saved ? " is-saved" : "")}>
            {saved ? "Guardado" : "Temporal"}
          </span>
          <span className="refine-result-note">{turn.message}</span>
          {openable && (
            <a className="refine-open" href={url || mediaSrc} target="_blank" rel="noopener noreferrer">
              Abrir {saved ? "guardado" : "original"} ↗
            </a>
          )}
        </div>
        {turn.kind === "video" && (
          <>
            <div
              className="refine-actions"
              role="group"
              aria-label="Acciones del vídeo"
              aria-busy={busy !== null}
            >
              <button
                type="button"
                className="btn-ghost refine-action"
                disabled={busy !== null}
                onClick={() => { void runAction("continue"); }}
              >
                Continuar vídeo
              </button>
              <button
                type="button"
                className="btn-ghost refine-action"
                disabled={busy !== null}
                onClick={() => { void runAction("first"); }}
              >
                Extraer fotograma inicial
              </button>
              <button
                type="button"
                className="btn-ghost refine-action"
                disabled={busy !== null}
                onClick={() => { void runAction("last"); }}
              >
                Extraer fotograma final
              </button>
              <button
                type="button"
                className="btn-ghost refine-action"
                disabled={busy !== null}
                onClick={() => { void runAction("download"); }}
              >
                Descargar fotograma
              </button>
            </div>
            {actionNote && <p className="refine-action-note" role="status" aria-live="polite">{actionNote}</p>}
            {actionError && <p className="refine-action-error" role="alert">{actionError}</p>}
          </>
        )}
      </div>
    );
  }

  return (
    <div
      className={"refine-frame" + (isActive ? " is-active" : "") + " is-" + turn.status}
      style={{ aspectRatio: ratio }}
      role="status"
      aria-live="polite"
    >
      <span className="refine-dots" aria-hidden="true" />
      <span className="refine-fog" aria-hidden="true" />
      <span className="refine-badge">
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <circle className="refine-badge-dot" cx="6" cy="6" r="1.8" fill="currentColor" />
        </svg>
        {failed ? "Sin resultado visible" : label}
      </span>
      {failed && usable && (
        <a className="refine-open refine-fallback" href={url || mediaSrc} target="_blank" rel="noopener noreferrer">
          Abrir el archivo ↗
        </a>
      )}
      {turn.message && turn.message !== label && <span className="refine-msg">{turn.message}</span>}
      {turn.ticket && !isActive && (
        <button type="button" className="btn-ghost refine-consult" onClick={() => consult(turn.ticket as string)}>
          Consultar estado
        </button>
      )}
    </div>
  );
}
