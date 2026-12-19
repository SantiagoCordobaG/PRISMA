"use client";

import { useEffect, useRef, useState } from "react";
import { DEFAULT_VIDEO_RESOLUTION, VIDEO_RESOLUTIONS, estimateVideoCostUsd, formatUsd, isVideoResolution, type VideoResolution } from "../../lib/video";

type Props = {
  authenticated: boolean;
  onRequireLogin: () => void;
  onExpired: () => void;
};

type Result = { kind: "video" | "image"; url: string } | null;

const MAX_MINUTES = 15;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

export default function GeneratorForm({ authenticated, onRequireLogin, onExpired }: Props) {
  const [mode, setMode] = useState<"video" | "image">("video");
  const [prompt, setPrompt] = useState("");
  const [ratio, setRatio] = useState("16:9");
  const [duration, setDuration] = useState("5");
  const [resolution, setResolution] = useState<VideoResolution>(DEFAULT_VIDEO_RESOLUTION);
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const [ticket, setTicket] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const pollTimer = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const startedAt = useRef(0);
  const attempt = useRef(0);
  const wasAuth = useRef(authenticated);
  const fileInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);

  const isVideo = mode === "video";

  // Pide al Historial que se actualice sin reenviar ninguna generación.
  const refreshHistory = () => {
    if (authenticated) window.dispatchEvent(new Event("prisma:history-refresh"));
  };

  // Tras un 5xx o un fallo de red no sabemos si el servidor llegó a aceptar el envío.
  const markUncertain = (status?: number) => {
    setUncertain(true);
    if (status === 502 || status === 503 || status === 504) refreshHistory();
  };

  const stopPolling = () => {
    if (pollTimer.current !== null) {
      window.clearTimeout(pollTimer.current);
      pollTimer.current = null;
    }
  };

  const abortInFlight = () => {
    abortRef.current?.abort();
    abortRef.current = null;
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopPolling();
      abortInFlight();
    };
  }, []);

  // Al cerrar sesión de verdad: cancelar operaciones y limpiar estado.
  useEffect(() => {
    if (wasAuth.current && !authenticated) {
      stopPolling();
      abortInFlight();
      setBusy(false);
      setResult(null);
      setTicket(null);
      setAccepted(false);
      setUncertain(false);
      setMessage("");
    }
    if (!wasAuth.current && authenticated) {
      setMessage("");
    }
    wasAuth.current = authenticated;
  }, [authenticated]);

  const onFile = (f: File | null) => {
    setMessage("");
    if (!f) { setFile(null); return; }
    if (!IMAGE_TYPES.includes(f.type)) {
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
      setMessage("La referencia debe ser JPG, PNG o WebP.");
      return;
    }
    if (f.size > 3 * 1024 * 1024) {
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
      setMessage("La referencia supera 3 MiB.");
      return;
    }
    setFile(f);
  };

  const poll = async (t: string) => {
    if (!mounted.current) return;
    const elapsed = Date.now() - startedAt.current;
    if (elapsed > MAX_MINUTES * 60 * 1000) {
      setBusy(false);
      setMessage("La generación sigue pendiente. Puedes consultar el estado sin volver a enviarla.");
      return;
    }
    attempt.current += 1;
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch(`/api/generate?ticket=${encodeURIComponent(t)}`, { signal: controller.signal });
      abortRef.current = null;
      if (!mounted.current) return;
      if (res.status === 401) {
        stopPolling();
        setBusy(false);
        setUncertain(false);
        onExpired();
        setMessage("La sesión ha caducado. Inicia sesión y consulta el estado de nuevo.");
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBusy(false);
        setMessage(data.error || "No se pudo consultar el estado. El ticket se conserva.");
        if (res.status >= 500) markUncertain(res.status);
        return;
      }
      if (data.status === "completed" && data.url) {
        setResult({ kind: isVideo ? "video" : "image", url: String(data.url) });
        setTicket(null);
        setAccepted(false);
        setUncertain(false);
        setBusy(false);
        setMessage("Resultado temporal. Comprueba la copia guardada en el Historial.");
        window.dispatchEvent(new Event("prisma:history-refresh"));
        return;
      }
      if (data.status === "queued" || data.status === "in_progress") {
        setMessage(data.status === "queued" ? "En cola…" : "Generando…");
        const delay = Math.min(10000, 2000 + attempt.current * 1000);
        pollTimer.current = window.setTimeout(() => poll(t), delay);
        return;
      }
      setBusy(false);
      setMessage(data.error || "La generación terminó sin resultado.");
    } catch (err) {
      abortRef.current = null;
      if (!mounted.current || (err instanceof DOMException && err.name === "AbortError")) return;
      setBusy(false);
      setMessage("No se pudo consultar el estado por un problema de red. El ticket se conserva: puedes consultarlo de nuevo.");
      setUncertain(true);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return; // evita dobles envíos
    setMessage("");
    setResult(null);
    setAccepted(false);
    setUncertain(false);
    const text = prompt.trim();
    if (!text) { setMessage("Escribe una idea para continuar."); return; }
    if (!authenticated) {
      onRequireLogin();
      setMessage("Inicia sesión para generar. Tu idea se conserva.");
      return;
    }
    stopPolling();
    abortInFlight();
    startedAt.current = Date.now();
    attempt.current = 0;
    setBusy(true);
    setTicket(null);

    const body = new FormData();
    body.append("mode", mode);
    body.append("prompt", text.slice(0, 600));
    body.append("ratio", ratio);
    if (isVideo) { body.append("duration", duration); body.append("resolution", resolution); }
    if (isVideo && file) body.append("image", file);

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body,
        signal: controller.signal
      });
      abortRef.current = null;
      if (!mounted.current) return;
      if (res.status === 401) {
        setBusy(false);
        setUncertain(false);
        onExpired();
        onRequireLogin();
        setMessage("Inicia sesión para generar. Tu idea se conserva.");
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBusy(false);
        setMessage(data.error || "No se pudo iniciar la generación.");
        if (res.status >= 500) markUncertain(res.status);
        return;
      }
      if (data.ticket) {
        setTicket(String(data.ticket));
        setAccepted(true);
        setUncertain(false);
        window.dispatchEvent(new Event("prisma:history-refresh"));
        setMessage("En cola…");
        poll(String(data.ticket));
      } else if (data.url) {
        setResult({ kind: isVideo ? "video" : "image", url: String(data.url) });
        setBusy(false);
      } else {
        setBusy(false);
        setMessage("El servidor no devolvió un ticket de generación.");
      }
    } catch (err) {
      abortRef.current = null;
      if (!mounted.current || (err instanceof DOMException && err.name === "AbortError")) return;
      setBusy(false);
      setMessage("No se pudo confirmar el envío por un problema de red. No se reintenta automáticamente.");
      setUncertain(true);
    }
  };

  const consultAgain = () => {
    if (!ticket || busy) return;
    setBusy(true);
    setMessage("Consultando de nuevo…");
    startedAt.current = Date.now();
    attempt.current = 0;
    poll(ticket);
  };

  const safeUrl = result && /^https?:\/\//i.test(result.url) ? result.url : "";

  return (
    <>
      <div className="mode-toggle" role="group" aria-label="Tipo de contenido">
        <button type="button" className={"mode" + (isVideo ? " is-active" : "")} aria-pressed={isVideo} onClick={() => setMode("video")}>
          <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M4 2.5 11.5 7 4 11.5Z" fill="currentColor" /></svg>
          Vídeo
        </button>
        <button type="button" className={"mode" + (!isVideo ? " is-active" : "")} aria-pressed={!isVideo} onClick={() => setMode("image")}>
          <svg viewBox="0 0 14 14" aria-hidden="true"><rect x="1.8" y="2.3" width="10.4" height="9.4" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.2" /><circle cx="5" cy="5.6" r="1.1" fill="currentColor" /><path d="m2.5 10 3-3 2 2 2.2-2.2 2.3 2.4" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>
          Imagen
        </button>
      </div>

      <form className={"editor" + (isVideo ? "" : " mode-imagen")} onSubmit={submit} noValidate>
        <label className="sr-only" htmlFor="prompt">Describe lo que quieres generar</label>
        <textarea
          id="prompt"
          name="prompt"
          rows={1}
          maxLength={600}
          value={prompt}
          onChange={(e) => { setPrompt(e.target.value); setMessage(""); }}
          placeholder={isVideo ? "Describe el vídeo que quieres generar..." : "Describe la imagen que quieres generar..."}
        />

        <div className="editor-toolbar">
          <div className="tb-left">
            {isVideo && (
              <>
                <button type="button" className="icon-btn" aria-label="Adjuntar imagen de referencia" title="Imagen de referencia" onClick={() => fileInput.current?.click()}>
                  <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 2v10M2 7h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
                </button>
                <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
                {file && (
                  <span className="ref-chip">
                    <span>{file.name}</span>
                    <button type="button" aria-label="Quitar imagen de referencia" onClick={() => { setFile(null); if (fileInput.current) fileInput.current.value = ""; }}>×</button>
                  </span>
                )}
              </>
            )}

            <label className="select">
              <span className="sr-only">Formato</span>
              <select id="ratio" value={ratio} onChange={(e) => setRatio(e.target.value)}>
                <option>16:9</option>
                <option>9:16</option>
                <option>1:1</option>
                <option>4:3</option>
              </select>
              <svg viewBox="0 0 10 6" aria-hidden="true"><path d="m1 1 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
            </label>

            {isVideo && (
              <label className="select" id="durationField">
                <span className="sr-only">Duración</span>
                <select id="duration" value={duration} onChange={(e) => setDuration(e.target.value)}>
                  <option value="5">5 s</option>
                  <option value="10">10 s</option>
                </select>
                <svg viewBox="0 0 10 6" aria-hidden="true"><path d="m1 1 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
              </label>
            )}

            {isVideo && (
              <label className="select select-resolution" id="resolutionField">
                <span className="select-label">Resolución</span>
                <select id="resolution" value={resolution} aria-label="Resolución" onChange={(e) => { if (isVideoResolution(e.target.value)) setResolution(e.target.value); }}>
                  {VIDEO_RESOLUTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
                <svg viewBox="0 0 10 6" aria-hidden="true"><path d="m1 1 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
              </label>
            )}
          </div>

          <div className="tb-right">
            {isVideo && (
              <span className="cost" aria-live="polite">
                Coste estimado: {formatUsd(estimateVideoCostUsd(resolution, Number(duration)))}
              </span>
            )}
            {ticket && !busy && (
              <button type="button" className="btn-ghost" onClick={consultAgain}>Consultar estado</button>
            )}
            <button className="btn-generate" type="submit" disabled={busy}>
              {busy ? "GENERANDO…" : "GENERAR"}
              <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 9 9 3M4 3h5v5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          </div>
        </div>

        <p className="form-msg" role="status" aria-live="polite">{message}</p>
        {accepted && !result && (
          <p className="form-note" role="note">
            Solicitud aceptada. Puedes cerrar esta página y consultar el Historial más tarde; el archivo solo estará guardado cuando figure como «Guardado».
          </p>
        )}
        {uncertain && (
          <div className="uncertain" role="alert">
            <p>No hay confirmación de que la solicitud se haya registrado. No vuelvas a pulsar Generar: podrías duplicar el trabajo. Consúltalo en el Historial.</p>
            {authenticated ? (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  refreshHistory();
                  document.getElementById("historial")?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
              >
                Consultar Historial
              </button>
            ) : (
              <p>Inicia sesión para consultar el Historial.</p>
            )}
          </div>
        )}

        {result && (
          <div className="result">
            {result.kind === "video" ? (
              <video controls src={result.url} aria-label="Vídeo generado" />
            ) : (
              <img src={result.url} alt="Imagen generada" style={{ maxHeight: 320 }} />
            )}
            {safeUrl && <a href={safeUrl} target="_blank" rel="noopener noreferrer">Abrir resultado temporal ↗</a>}
            <p className="form-note">Este enlace es temporal; la copia guardada se consulta en el Historial.</p>
          </div>
        )}
      </form>
    </>
  );
}
