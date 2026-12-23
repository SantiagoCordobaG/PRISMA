"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useChat } from "./ChatProvider";
import ReferenceList from "./ReferenceList";
import { useReferenceAttachments } from "./use-reference-attachments";
import { useFrameAttachments } from "./use-frame-attachments";
import FrameDropzone from "./FrameDropzone";
import VideoModeSelector from "./VideoModeSelector";
import ImageModeSelector from "./ImageModeSelector";
import { useImagePhoto } from "./use-image-photo";
import type { ImageMode } from "../../lib/image";
import { imageFilesFromClipboard } from "../../lib/clipboard-images";
import { MAX_PROMPT_CHARS, MAX_VIDEO_REFERENCES, promptLength } from "../../lib/generation-limits";
import { DEFAULT_VIDEO_RESOLUTION, VIDEO_DURATIONS, VIDEO_RESOLUTIONS, estimateVideoCostUsd, formatUsd, isVideoResolution, type VideoMode, type VideoResolution } from "../../lib/video";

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
  const [videoMode, setVideoMode] = useState<VideoMode>("text");
  const [imageMode, setImageMode] = useState<ImageMode>("text");
  const [audio, setAudio] = useState(true);
  const { files, add, remove, reset } = useReferenceAttachments();
  const frames = useFrameAttachments();
  const photo = useImagePhoto();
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

  const addFiles = (incoming: File[]): number => {
    setMessage("");
    const result = add(incoming);
    if (result.invalid) setMessage(result.invalid);
    else if (result.overLimit) setMessage(`Máximo ${MAX_VIDEO_REFERENCES} fotos: quita alguna para añadir más.`);
    return result.added;
  };

  const onFiles = (list: FileList | null) => {
    addFiles(list ? Array.from(list) : []);
    if (fileInput.current) fileInput.current.value = "";
  };

  // Pegar una foto real en Imagen–Desde una foto; lotes se rechazan sin perder la anterior.
  const addPhotoFiles = (incoming: File[]): boolean => {
    setMessage("");
    if (!incoming.length) return false;
    if (incoming.length > 1) {
      setMessage("Adjunta o pega una sola foto.");
      return false;
    }
    const problem = photo.setPhoto(incoming[0]);
    if (problem) {
      setMessage(problem);
      return false;
    }
    return true;
  };

  // Pegar en Vídeo (solo Referencias): fotos reales se acumulan; el texto sigue nativo.
  const onPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (stagingRef.current) return;
    const images = imageFilesFromClipboard(event.clipboardData);
    if (!images.length) return;
    if (isVideo) {
      if (videoMode !== "references") return;
      event.preventDefault();
      addFiles(images);
      return;
    }
    if (imageMode !== "reference") return;
    event.preventDefault();
    addPhotoFiles(images);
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
      const isFrames = isVideo && videoMode === "frames";
      const currentFrames = frames.getState();
      const outcome = await sendTurn({
        mode,
        prompt: text,
        ratio,
        duration,
        resolution,
        videoMode: isVideo ? videoMode : undefined,
        audio: isVideo ? audio : undefined,
        files: isVideo && videoMode === "references" ? files.map((item) => item.file) : [],
        startFrame: isFrames ? currentFrames.start?.file ?? null : null,
        endFrame: isFrames ? currentFrames.end?.file ?? null : null,
        imageMode: isVideo ? undefined : imageMode,
        imagePhoto: !isVideo && imageMode === "reference" ? photo.getState()?.file ?? null : null,
      });
      // Una resolución tardía no navega desde un formulario ya desmontado.
      if (!mountedRef.current) return;
      if (outcome.kind === "dispatched") {
        setPrompt("");
        reset();
        frames.reset();
        if (!isVideo && imageMode === "reference") photo.remove();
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

      {isVideo && (
        <VideoModeSelector
          value={videoMode}
          disabled={staging}
          onChange={(next) => { setVideoMode(next); setMessage(""); }}
        />
      )}
      {!isVideo && (
        <ImageModeSelector
          value={imageMode}
          disabled={staging}
          onChange={(next) => { setImageMode(next); setMessage(""); }}
        />
      )}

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

        {!isVideo && imageMode === "reference" && (
          <div className="frame-grid image-photo-grid">
            <FrameDropzone
              label="Foto de origen"
              idSuffix="image"
              previewUrl={photo.photo?.url}
              disabled={staging}
              onFile={(file) => photo.setPhoto(file)}
              onFiles={addPhotoFiles}
              onRemove={() => { photo.remove(); setMessage(""); }}
              onError={setMessage}
              placeholder="Arrastra una foto o pulsa para elegirla"
              helpId="image-photo-help"
            />
            <p id="image-photo-help" className="image-photo-help">JPG, PNG o WebP. Arrastra, pega o elige una sola foto; se sube al pulsar Generar.</p>
          </div>
        )}

        {isVideo && videoMode === "references" && (
          <div className="ref-space">
            <ReferenceList files={files} disabled={staging} onRemove={(id) => { remove(id); setMessage(""); }} />
          </div>
        )}

        {isVideo && videoMode === "frames" && (
          <div className="frame-grid">
            <FrameDropzone
              label="Fotograma inicial"
              previewUrl={frames.start?.url}
              disabled={staging}
              onFile={(file) => frames.setStart(file)}
              onRemove={frames.removeStart}
              onError={setMessage}
            />
            <FrameDropzone
              label="Fotograma final"
              previewUrl={frames.end?.url}
              disabled={staging || !frames.start}
              onFile={(file) => frames.setEnd(file)}
              onRemove={frames.removeEnd}
              onError={setMessage}
            />
          </div>
        )}

        <div className="editor-toolbar">
          <div className="tb-left">
            {isVideo && videoMode === "references" && (
              <>
                <button type="button" className="icon-btn" aria-label="Adjuntar fotos de referencia" title="Fotos de referencia" disabled={staging} onClick={() => fileInput.current?.click()}>
                  <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 2v10M2 7h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
                </button>
                <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden disabled={staging} onChange={(e) => onFiles(e.target.files)} />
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
                  {VIDEO_DURATIONS.map((seconds) => <option key={seconds} value={seconds}>{seconds} s</option>)}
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

            {isVideo && (
              <label className="select select-audio" id="audioField">
                <span className="sr-only">Audio</span>
                <select id="audio" value={audio ? "true" : "false"} disabled={staging} aria-label="Audio" onChange={(e) => setAudio(e.target.value === "true")}>
                  <option value="true">Con audio</option>
                  <option value="false">Sin audio</option>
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
