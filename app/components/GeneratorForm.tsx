"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useChat } from "./ChatProvider";
import { validateImageFile } from "./image-prep";
import { imageFilesFromClipboard } from "../../lib/clipboard-images";
import { MAX_PROMPT_CHARS, promptLength } from "../../lib/generation-limits";
import { DEFAULT_VIDEO_RESOLUTION, VIDEO_RESOLUTIONS, estimateVideoCostUsd, formatUsd, isVideoResolution, type VideoResolution } from "../../lib/video";

type Props = {
  authenticated: boolean;
  onRequireLogin: () => void;
};

const PROMPT_MAX_HEIGHT = 168;

export default function GeneratorForm({ authenticated, onRequireLogin }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const { submit: sendTurn, submitting } = useChat();
  const [mode, setMode] = useState<"video" | "image">("video");
  const [prompt, setPrompt] = useState("");
  const [ratio, setRatio] = useState("16:9");
  const [duration, setDuration] = useState("5");
  const [resolution, setResolution] = useState<VideoResolution>(DEFAULT_VIDEO_RESOLUTION);
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const [staging, setStaging] = useState(false);
  const mountedRef = useRef(true);
  const stagingRef = useRef(false);
  stagingRef.current = staging;
  const fileInput = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  const isVideo = mode === "video";
  const used = promptLength(prompt);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // Crece de forma acotada; a partir del tope hace scroll y nunca tapa Generar.
  useEffect(() => {
    const el = promptRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, PROMPT_MAX_HEIGHT)}px`;
  }, [prompt]);

  const onFile = (f: File | null) => {
    setMessage("");
    if (!f) { setFile(null); return; }
    const invalid = validateImageFile(f);
    if (invalid) {
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
      setMessage(invalid);
      return;
    }
    setFile(f);
  };

  // Pegar en Vídeo: una foto válida sustituye la anterior; varias o inválida avisan sin borrarla.
  const onPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (!isVideo || stagingRef.current) return;
    const images = imageFilesFromClipboard(event.clipboardData);
    if (!images.length) return;
    event.preventDefault();
    setMessage("");
    if (images.length > 1) {
      setMessage("La portada admite una sola foto de referencia: pega una cada vez.");
      return;
    }
    const invalid = validateImageFile(images[0]);
    if (invalid) { setMessage(invalid); return; }
    setFile(images[0]);
    if (fileInput.current) fileInput.current.value = "";
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting || stagingRef.current) return; // guarda compartida: un solo pago a la vez desde Home o chat
    setMessage("");
    const text = prompt.trim();
    if (!text) { setMessage("Escribe una idea para continuar."); return; }
    if (used > MAX_PROMPT_CHARS) {
      setMessage(`El texto supera ${MAX_PROMPT_CHARS} caracteres: acórtalo para generar.`);
      return;
    }
    if (!authenticated) {
      onRequireLogin();
      setMessage("Inicia sesión para generar. Tu idea se conserva.");
      return;
    }
    setStaging(true);
    try {
      const outcome = await sendTurn({
        mode,
        prompt: text,
        ratio,
        duration,
        resolution,
        files: isVideo && file ? [file] : [],
      });
      // Una resolución tardía no navega desde un formulario ya desmontado.
      if (!mountedRef.current) return;
      if (outcome.kind === "dispatched") {
        setPrompt("");
        setFile(null);
        if (fileInput.current) fileInput.current.value = "";
        // El primer envío abre /chat al despachar, sin esperar la respuesta del POST.
        if (pathname !== "/chat") router.push("/chat");
      } else if (outcome.kind === "session") {
        onRequireLogin();
        setMessage(outcome.message);
      } else if (outcome.kind !== "blocked") {
        setMessage(outcome.message);
      }
    } finally {
      if (mountedRef.current) setStaging(false);
    }
  };

  return (
    <>
      <div className="mode-toggle" role="group" aria-label="Tipo de contenido">
        <button type="button" className={"mode" + (isVideo ? " is-active" : "")} aria-pressed={isVideo} disabled={staging} onClick={() => setMode("video")}>
          <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M4 2.5 11.5 7 4 11.5Z" fill="currentColor" /></svg>
          Vídeo
        </button>
        <button type="button" className={"mode" + (!isVideo ? " is-active" : "")} aria-pressed={!isVideo} disabled={staging} onClick={() => setMode("image")}>
          <svg viewBox="0 0 14 14" aria-hidden="true"><rect x="1.8" y="2.3" width="10.4" height="9.4" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.2" /><circle cx="5" cy="5.6" r="1.1" fill="currentColor" /><path d="m2.5 10 3-3 2 2 2.2-2.2 2.3 2.4" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>
          Imagen
        </button>
      </div>

      <form className={"editor" + (isVideo ? "" : " mode-imagen")} onSubmit={submit} noValidate>
        <label className="sr-only" htmlFor="prompt">Describe lo que quieres generar</label>
        <textarea
          ref={promptRef}
          id="prompt"
          name="prompt"
          rows={1}
          value={prompt}
          disabled={staging}
          aria-invalid={used > MAX_PROMPT_CHARS}
          aria-describedby="prompt-count"
          onChange={(e) => { setPrompt(e.target.value); setMessage(""); }}
          onPaste={onPaste}
          placeholder={isVideo ? "Describe el vídeo que quieres generar..." : "Describe la imagen que quieres generar..."}
        />
        <span
          id="prompt-count"
          className={"char-count" + (used > MAX_PROMPT_CHARS ? " is-over" : "")}
        >
          {used} / {MAX_PROMPT_CHARS}
        </span>

        <div className="editor-toolbar">
          <div className="tb-left">
            {isVideo && (
              <>
                <button type="button" className="icon-btn" aria-label="Adjuntar imagen de referencia" title="Imagen de referencia" disabled={staging} onClick={() => fileInput.current?.click()}>
                  <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 2v10M2 7h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
                </button>
                <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={staging} onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
                {file && (
                  <span className="ref-chip">
                    <span>{file.name}</span>
                    <button type="button" aria-label="Quitar imagen de referencia" disabled={staging} onClick={() => { setFile(null); if (fileInput.current) fileInput.current.value = ""; }}>×</button>
                  </span>
                )}
              </>
            )}

            <label className="select">
              <span className="sr-only">Formato</span>
              <select id="ratio" value={ratio} disabled={staging} onChange={(e) => setRatio(e.target.value)}>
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
                <select id="duration" value={duration} disabled={staging} onChange={(e) => setDuration(e.target.value)}>
                  <option value="5">5 s</option>
                  <option value="10">10 s</option>
                </select>
                <svg viewBox="0 0 10 6" aria-hidden="true"><path d="m1 1 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
              </label>
            )}

            {isVideo && (
              <label className="select select-resolution" id="resolutionField">
                <span className="select-label">Resolución</span>
                <select id="resolution" value={resolution} disabled={staging} aria-label="Resolución" onChange={(e) => { if (isVideoResolution(e.target.value)) setResolution(e.target.value); }}>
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
            <button className="btn-generate" type="submit" disabled={submitting}>
              {submitting ? "GENERANDO…" : "GENERAR"}
              <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 9 9 3M4 3h5v5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          </div>
        </div>

        <p className="form-msg" role="status" aria-live="polite">{message}</p>
      </form>
    </>
  );
}
