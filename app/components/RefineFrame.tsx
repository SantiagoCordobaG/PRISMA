"use client";

import { useState } from "react";
import { useChat } from "./ChatProvider";
import type { ChatTurn } from "./ChatProvider";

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
const SAFE_HTTP = /^https?:\/\//i;
const ACTIVE = new Set(["sending", "queued", "in_progress"]);

export default function RefineFrame({ turn }: { turn: ChatTurn }) {
  const { consult } = useChat();
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const label =
    turn.status === "in_progress" ? (turn.kind === "video" ? "Generando vídeo" : "Generando imagen") : LABEL[turn.status];
  const url = turn.resultUrl ?? "";
  const usable = SAFE_FILE.test(url) || SAFE_HTTP.test(url);
  const openable = SAFE_HTTP.test(url) || SAFE_FILE.test(url);
  const saved = SAFE_FILE.test(url);
  const isActive = ACTIVE.has(turn.status);
  const ratio = /^\d+:\d+$/.test(turn.ratio) ? turn.ratio.replace(":", " / ") : "16 / 9";

  if (turn.status === "completed" && usable && !failed) {
    return (
      <div className={"refine-result" + (loaded ? " is-loaded" : "")}>
        {turn.kind === "video" ? (
          <video
            className="refine-media"
            src={url}
            controls
            preload="metadata"
            playsInline
            aria-label="Vídeo generado"
            onLoadedData={() => setLoaded(true)}
            onError={() => setFailed(true)}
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
            <a className="refine-open" href={url} target="_blank" rel="noopener noreferrer">
              Abrir {saved ? "guardado" : "original"} ↗
            </a>
          )}
        </div>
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
        <a className="refine-open refine-fallback" href={url} target="_blank" rel="noopener noreferrer">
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
