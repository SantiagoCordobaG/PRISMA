"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import History from "../components/History";
import LoginDialog from "../components/LoginDialog";
import RefineFrame, { type FrameMeta } from "../components/RefineFrame";
import FrameDropzone from "../components/FrameDropzone";
import VideoModeSelector from "../components/VideoModeSelector";
import ImageModeSelector from "../components/ImageModeSelector";
import { useImagePhoto } from "../components/use-image-photo";
import { useFrameAttachments } from "../components/use-frame-attachments";
import { inferVideoRatio, inferVideoResolution } from "../components/video-frame";
import { useChat, type ChatTurn } from "../components/ChatProvider";
import { validateImageFile } from "../components/image-prep";
import { imageFilesFromClipboard } from "../../lib/clipboard-images";
import { MAX_PROMPT_CHARS, MAX_VIDEO_REFERENCES, promptLength } from "../../lib/generation-limits";
import type { ImageMode } from "../../lib/image";
import {
  DEFAULT_VIDEO_RESOLUTION,
  VIDEO_DURATIONS,
  VIDEO_RESOLUTIONS,
  estimateVideoCostUsd,
  formatUsd,
  isVideoResolution,
  type VideoMode,
  type VideoResolution,
} from "../../lib/video";
import "./chat.css";

const PROMPT_MAX_HEIGHT = 140;
type Attachment = { id: string; file: File; url: string };
const ARCHIVE_STATUS: Record<string, string> = {
  submitting: "Enviando",
  queued: "En cola",
  in_progress: "Generando",
  completed: "Guardado",
  failed: "Falló",
  unknown: "Desconocido",
};

export default function ChatPage() {
  const router = useRouter();
  const {
    turns, submitting, authenticated, sessionError, selected,
    submit, openArchived, closeArchived, setAuthenticated, logout,
  } = useChat();
  const [loginOpen, setLoginOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [mode, setMode] = useState<"video" | "image">("video");
  const [prompt, setPrompt] = useState("");
  const [ratio, setRatio] = useState("16:9");
  const [duration, setDuration] = useState("5");
  const [resolution, setResolution] = useState<VideoResolution>(DEFAULT_VIDEO_RESOLUTION);
  const [videoMode, setVideoMode] = useState<VideoMode>("text");
  const [imageMode, setImageMode] = useState<ImageMode>("text");
  const [audio, setAudio] = useState(true);
  const [files, setFiles] = useState<Attachment[]>([]);
  const frames = useFrameAttachments();
  const photo = useImagePhoto();
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [staging, setStaging] = useState(false);
  const mountedRef = useRef(true);
  const sidebarButton = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const filesRef = useRef<Attachment[]>([]);
  filesRef.current = files;
  const stagingRef = useRef(false);
  stagingRef.current = staging;
  const threadRef = useRef<HTMLDivElement>(null);
  const pinToBottom = useRef(true);
  const wasAtEnd = useRef(true);
  const prevTurns = useRef(0);
  const isVideo = mode === "video";
  const isFrames = isVideo && videoMode === "frames";
  const isReferences = isVideo && videoMode === "references";
  const isImageReference = !isVideo && imageMode === "reference";

  // Drawer: foco dentro mientras está abierto, Escape cierra y devuelve el foco.
  useEffect(() => {
    if (!sidebarOpen) return;
    const sidebar = document.getElementById("chat-sidebar");
    const focusables = () =>
      Array.from(
        sidebar?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ) ?? []
      ).filter((el) => el.offsetParent !== null);
    focusables()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSidebarOpen(false);
        sidebarButton.current?.focus();
        return;
      }
      if (event.key !== "Tab") return;
      const list = focusables();
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [sidebarOpen]);

  // Solo se desplaza el hilo: a cero al abrir un archivado, y al final al enviar o volver.
  useEffect(() => {
    const thread = threadRef.current;
    if (!thread) return;
    const onScroll = () => {
      pinToBottom.current = thread.scrollHeight - thread.scrollTop - thread.clientHeight <= 24;
    };
    thread.addEventListener("scroll", onScroll, { passive: true });
    return () => thread.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const thread = threadRef.current;
    if (!thread) return;
    if (selected) {
      wasAtEnd.current = pinToBottom.current;
      pinToBottom.current = false;
      thread.scrollTo({ top: 0, behavior: "auto" });
      return;
    }
    if (!wasAtEnd.current || !turns.length) return;
    pinToBottom.current = true;
    const frame = requestAnimationFrame(() => thread.scrollTo({ top: thread.scrollHeight, behavior: "auto" }));
    return () => cancelAnimationFrame(frame);
  }, [selected, turns.length]);

  // Los medios remontados cambian de tamaño después: se reancla solo si el usuario seguía al final.
  useEffect(() => {
    const thread = threadRef.current;
    if (selected || !turns.length || !thread) return;
    const pin = () => {
      if (!pinToBottom.current) return;
      thread.scrollTo({ top: thread.scrollHeight, behavior: "auto" });
    };
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(pin) : null;
    thread.querySelectorAll(".chat-idea, .refine-frame, .refine-result, .refine-media").forEach((node) => observer?.observe(node));
    const media = Array.from(thread.querySelectorAll("img, video"));
    media.forEach((el) => { el.addEventListener("load", pin); el.addEventListener("loadedmetadata", pin); });
    pin();
    return () => {
      observer?.disconnect();
      media.forEach((el) => { el.removeEventListener("load", pin); el.removeEventListener("loadedmetadata", pin); });
    };
  }, [turns, selected]);

  // Al enviar, el foco pasa al último turno sin arrastrar el documento.
  useEffect(() => {
    if (turns.length > prevTurns.current) {
      threadRef.current?.querySelector<HTMLElement>(".chat-turn:last-child")?.focus({ preventScroll: true });
    }
    prevTurns.current = turns.length;
  }, [turns.length]);

  const doLogout = async () => {
    const result = await logout();
    if (result.ok) router.push("/");
  };

  // El prompt crece acotado y luego hace scroll: nunca tapa Generar.
  useEffect(() => {
    const el = promptRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, PROMPT_MAX_HEIGHT)}px`;
  }, [prompt]);

  // Sin fugas: las miniaturas se revocan al desmontar.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const item of filesRef.current) URL.revokeObjectURL(item.url);
    };
  }, []);

  const resetAttachments = () => {
    for (const item of files) URL.revokeObjectURL(item.url);
    setFiles([]);
    if (fileInput.current) fileInput.current.value = "";
  };

  const removeAttachment = (id: string) => {
    // Revocación en el evento, nunca dentro del actualizador de estado.
    const target = files.find((item) => item.id === id);
    if (target) URL.revokeObjectURL(target.url);
    setFiles((prev) => prev.filter((item) => item.id !== id));
    setMessage("");
  };

  const addFiles = (incoming: File[]): number => {
    setMessage("");
    if (!incoming.length) return 0;
    const added: Attachment[] = [];
    let invalidMessage = "";
    let overLimit = 0;
    // Valida cada archivo antes de consumir cupo: un inválido no bloquea al siguiente.
    for (const f of incoming) {
      const invalid = validateImageFile(f);
      if (invalid) { invalidMessage = invalid; continue; }
      if (files.length + added.length >= MAX_VIDEO_REFERENCES) { overLimit += 1; continue; }
      added.push({ id: `${f.name}-${f.size}-${crypto.randomUUID?.() ?? Math.random().toString(16)}`, file: f, url: URL.createObjectURL(f) });
    }
    if (invalidMessage) setMessage(invalidMessage);
    else if (overLimit) setMessage(`Máximo ${MAX_VIDEO_REFERENCES} fotos: quita alguna para añadir más.`);
    if (added.length) setFiles((prev) => [...prev, ...added]);
    return added.length;
  };

  const onFiles = (list: FileList | null) => {
    addFiles(list ? Array.from(list) : []);
    if (fileInput.current) fileInput.current.value = "";
  };

  const changeVideoMode = (next: VideoMode) => {
    setVideoMode(next);
    setMessage("");
    // En móvil, Referencias necesita el botón de adjuntar dentro de Opciones.
    if (next === "references" && typeof window !== "undefined" && !window.matchMedia("(min-width: 720px)").matches) {
      setOptionsOpen(true);
    }
  };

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

  // Pegar en Vídeo (solo Referencias) o en Imagen–Desde una foto; el texto sigue nativo.
  const onPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (stagingRef.current) return;
    const images = imageFilesFromClipboard(event.clipboardData);
    if (!images.length) return;
    if (isVideo) {
      if (!isReferences) return;
      event.preventDefault();
      if (addFiles(images)) setOptionsOpen(true);
      return;
    }
    if (!isImageReference) return;
    event.preventDefault();
    addPhotoFiles(images);
  };

  const continueVideo = (turn: ChatTurn, frame: File, meta: FrameMeta): string | null => {
    closeArchived();
    setMode("video");
    setVideoMode("frames");
    setOptionsOpen(false);
    const reliable =
      typeof turn.resolution === "string" ||
      typeof turn.duration === "string" ||
      typeof turn.videoMode === "string";
    setRatio(reliable && /^\d+:\d+$/.test(turn.ratio) ? turn.ratio : inferVideoRatio(meta.width, meta.height));
    setResolution(isVideoResolution(turn.resolution) ? turn.resolution : inferVideoResolution(meta.width, meta.height));
    setAudio(typeof turn.audio === "boolean" ? turn.audio : true);
    const problem = frames.setStart(frame, { clearEnd: true });
    if (problem) {
      setMessage(problem);
      return problem;
    }
    setMessage("Último fotograma cargado como fotograma inicial. Escribe cómo continúa el vídeo y pulsa Generar.");
    window.requestAnimationFrame(() => promptRef.current?.focus());
    return null;
  };

  const extractFrameIntoComposer = (
    _turn: ChatTurn,
    at: "first" | "last",
    frame: File,
    _meta: FrameMeta,
  ): string | null => {
    setMode("video");
    setVideoMode("frames");
    if (at === "first") {
      const problem = frames.setStart(frame, { clearEnd: true });
      if (problem) {
        setMessage(problem);
        return problem;
      }
      setMessage("Fotograma inicial cargado en el compositor.");
      return null;
    }
    if (!frames.getState().start) {
      const missing = "Añade o extrae primero un fotograma inicial.";
      setMessage(missing);
      return missing;
    }
    const problem = frames.setEnd(frame);
    if (problem) {
      setMessage(problem);
      return problem;
    }
    setMessage("Fotograma final cargado en el compositor.");
    return null;
  };

  const beforeExtract = (at: "first" | "last"): string | null =>
    at === "last" && !frames.getState().start ? "Añade o extrae primero un fotograma inicial." : null;

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting || stagingRef.current) return; // guarda compartida con Home
    setMessage("");
    const text = prompt.trim();
    if (!text) { setMessage("Escribe una idea para continuar."); return; }
    if (promptLength(prompt) > MAX_PROMPT_CHARS) {
      setMessage(`El texto supera ${MAX_PROMPT_CHARS} caracteres: acórtalo para generar.`);
      return;
    }
    if (!authenticated) {
      setLoginOpen(true);
      setMessage("Inicia sesión para generar. Tu idea se conserva.");
      return;
    }
    wasAtEnd.current = true;
    setStaging(true);
    try {
      // Solo se envía lo del submodo activo; los borradores de otros se conservan.
      const outcome = await submit({
        mode,
        prompt: text,
        ratio,
        duration,
        resolution,
        videoMode: isVideo ? videoMode : undefined,
        audio: isVideo ? audio : undefined,
        files: isReferences ? files.map((item) => item.file) : [],
        startFrame: isFrames ? frames.getState().start?.file ?? null : null,
        endFrame: isFrames ? frames.getState().end?.file ?? null : null,
        imageMode: isVideo ? undefined : imageMode,
        imagePhoto: isImageReference ? photo.getState()?.file ?? null : null,
      });
      if (!mountedRef.current) return;
      if (outcome.kind === "dispatched") {
        closeArchived();
        setPrompt("");
        resetAttachments();
        frames.reset();
        if (isImageReference) photo.remove();
      } else if (outcome.kind === "session") {
        setLoginOpen(true);
        setMessage(outcome.message);
      } else if (outcome.kind !== "blocked") {
        setMessage(outcome.message);
      }
    } finally {
      if (mountedRef.current) setStaging(false);
    }
  };

  const archiveCompleted = selected?.status === "completed";

  return (
    <>
      <a className="skip" href="#chat-composer">Saltar al compositor</a>

      <header className="chat-topbar">
        <button
          ref={sidebarButton}
          type="button"
          className="chat-icon-btn"
          aria-label={sidebarOpen ? "Cerrar historial" : "Abrir historial"}
          aria-expanded={sidebarOpen}
          aria-controls="chat-sidebar"
          onClick={() => setSidebarOpen((open) => !open)}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 4h12M2 8h12M2 12h8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </button>
        <Link className="chat-brand" href="/" aria-label="PRISMA, volver a la portada">
          <svg className="brand-symbol" viewBox="0 0 32 32" aria-hidden="true">
            <path d="M16 4 28 27H4Z" fill="none" stroke="#d7ff19" strokeWidth="2" strokeLinejoin="round" />
            <path d="M2 16h7" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
            <path d="M21 13h9M23 19h7" stroke="#d7ff19" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <span className="brand-name">PRISMA</span>
        </Link>
        <span className="chat-topbar-title">Chat de creación</span>
        <div className="chat-topbar-right">
          {authenticated ? (
            <button type="button" className="login" onClick={() => { void doLogout(); }}>Salir</button>
          ) : (
            <button type="button" className="login" onClick={() => setLoginOpen(true)}>Iniciar sesión</button>
          )}
        </div>
      </header>

      {sessionError && (
        <div className="chat-session-alert" role="alert">
          <p>{sessionError}</p>
          <button type="button" className="btn-ghost" onClick={() => setLoginOpen(true)}>Iniciar sesión</button>
        </div>
      )}

      <div className="chat-shell">
        <aside
          id="chat-sidebar"
          className={"chat-sidebar" + (sidebarOpen ? " is-open" : "")}
          aria-label="Historial lateral"
          inert={!sidebarOpen}
          aria-hidden={!sidebarOpen}
        >
          <div className="chat-sidebar-head">
            <h2>Historial</h2>
            <button type="button" className="chat-icon-btn chat-sidebar-close" aria-label="Cerrar historial" onClick={() => { setSidebarOpen(false); sidebarButton.current?.focus(); }}>×</button>
          </div>
          {authenticated ? (
            <History
              authenticated={authenticated}
              onExpired={() => setAuthenticated(false)}
              onSelect={(item) => {
                openArchived(item);
                setSidebarOpen(false);
                sidebarButton.current?.focus();
              }}
              compact
            />
          ) : (
            <p className="chat-sidebar-note">Inicia sesión para ver y abrir el historial compartido.</p>
          )}
        </aside>
        {sidebarOpen && <button type="button" className="chat-scrim" aria-label="Cerrar historial" onClick={() => { setSidebarOpen(false); sidebarButton.current?.focus(); }} />}

        <main className="chat-main" aria-label="Conversación de generación" inert={sidebarOpen ? true : undefined}>
          <div className="chat-thread" ref={threadRef}>
            {selected ? (
              <section className="chat-archive" aria-labelledby="archive-title">
                <div className="chat-archive-head">
                  <button type="button" className="btn-ghost" onClick={closeArchived}>← Volver al chat actual</button>
                  <h2 id="archive-title">Vista del historial</h2>
                </div>
                <article className="chat-idea chat-archive-idea" aria-label="Trabajo seleccionado">
                  <p>{selected.prompt || "Sin texto registrado"}</p>
                  <span className="chat-idea-meta">
                    {selected.mode === "image" ? "Imagen" : selected.mode === "video" ? "Vídeo" : "Contenido"}
                    {" · "}
                    {ARCHIVE_STATUS[selected.status] ?? "Desconocido"}
                  </span>
                </article>
                {archiveCompleted ? (
                  <RefineFrame
                    key={"archive-" + selected.id}
                    turn={{
                      id: "archive-" + selected.id,
                      prompt: selected.prompt,
                      kind: selected.mode === "image" ? "image" : "video",
                      ratio: "16:9",
                      status: "completed",
                      message: "Archivo guardado del Historial.",
                      ticket: null,
                      resultUrl: `/api/history/file?id=${encodeURIComponent(selected.id)}`,
                      ...(selected.mode === "video"
                        ? { streamUrl: `/api/video/source?id=${encodeURIComponent(selected.id)}` }
                        : {}),
                      createdAt: Date.now(),
                    }}
                    onContinue={continueVideo}
                    onExtractFrame={extractFrameIntoComposer}
                    beforeExtract={beforeExtract}
                  />
                ) : (
                  <p className="chat-archive-note">
                    Este trabajo no tiene archivo guardado todavía. Su estado real es «{ARCHIVE_STATUS[selected.status] ?? "Desconocido"}»; no se ha generado nada de nuevo.
                  </p>
                )}
              </section>
            ) : turns.length === 0 ? (
              <div className="chat-empty">
                <p>Describe una idea y PRISMA la convierte en vídeo o imagen.</p>
                <p className="chat-empty-sub">También puedes empezar desde <Link href="/">la portada</Link>. El historial guardado se abre desde el lateral sin generar de nuevo.</p>
              </div>
            ) : (
              <ul className="chat-turns">
                {turns.map((turn) => (
                  <li className="chat-turn" key={turn.id} tabIndex={-1}>
                    <article className="chat-idea" aria-label="Tu idea">
                      <p>{turn.prompt}</p>
                      <span className="chat-idea-meta">{turn.kind === "video" ? "Vídeo" : "Imagen"}</span>
                    </article>
                    <RefineFrame
                      turn={turn}
                      onContinue={continueVideo}
                      onExtractFrame={extractFrameIntoComposer}
                      beforeExtract={beforeExtract}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>

          <form className="chat-composer" id="chat-composer" onSubmit={send} noValidate>
            <div className="chat-composer-panel">
              <label className="sr-only" htmlFor="chat-prompt">Describe lo que quieres generar</label>
              <textarea
                ref={promptRef}
                id="chat-prompt"
                rows={1}
                value={prompt}
                disabled={staging}
                aria-invalid={promptLength(prompt) > MAX_PROMPT_CHARS}
                aria-describedby="chat-prompt-count"
                onChange={(e) => { setPrompt(e.target.value); setMessage(""); }}
                onPaste={onPaste}
                placeholder={isVideo ? "Describe el vídeo que quieres generar…" : "Describe la imagen que quieres generar…"}
              />
              <div className="chat-composer-meta">
                <span
                  id="chat-prompt-count"
                  className={"char-count" + (promptLength(prompt) > MAX_PROMPT_CHARS ? " is-over" : "")}
                >
                  {promptLength(prompt)} / {MAX_PROMPT_CHARS}
                </span>
                {isVideo && (
                  <span className="cost">Coste estimado: {formatUsd(estimateVideoCostUsd(resolution, Number(duration)))}</span>
                )}
              </div>
              {isVideo && (
                <VideoModeSelector
                  className="chat-video-modes"
                  value={videoMode}
                  disabled={staging}
                  onChange={changeVideoMode}
                />
              )}
              {!isVideo && (
                <ImageModeSelector
                  className="chat-video-modes chat-image-modes"
                  value={imageMode}
                  disabled={staging}
                  onChange={(next) => { setImageMode(next); setMessage(""); }}
                />
              )}
              {isImageReference && (
                <div className="frame-grid chat-frame-grid chat-image-photo-grid">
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
                    helpId="chat-image-photo-help"
                  />
                  <p id="chat-image-photo-help" className="image-photo-help">JPG, PNG o WebP. Arrastra, pega o elige una sola foto; se sube al pulsar Generar.</p>
                </div>
              )}
              {isFrames && (
                <div className="frame-grid chat-frame-grid">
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
              <div className="chat-composer-actions">
                <div className="mode-toggle chat-mode" role="group" aria-label="Tipo de contenido">
                  <label className="chat-mode-select">
                    <span className="sr-only">Tipo de contenido</span>
                    <select value={mode} disabled={staging} onChange={(e) => setMode(e.target.value === "image" ? "image" : "video")}>
                      <option value="video">Vídeo</option>
                      <option value="image">Imagen</option>
                    </select>
                    <svg viewBox="0 0 10 6" aria-hidden="true"><path d="m1 1 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
                  </label>
                </div>
                <button
                  type="button"
                  className="chat-options-toggle"
                  aria-expanded={optionsOpen}
                  aria-controls="chat-options"
                  onClick={() => setOptionsOpen((open) => !open)}
                >
                  Opciones
                </button>
                <div className={"chat-composer-toolbar" + (optionsOpen ? " is-open" : "")} id="chat-options">
                  {isReferences && (
                    <>
                      <button type="button" className="icon-btn" aria-label="Adjuntar fotos de referencia" title="Fotos de referencia" disabled={staging} onClick={() => fileInput.current?.click()}>
                        <svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 2v10M2 7h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
                      </button>
                      <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden disabled={staging} onChange={(e) => onFiles(e.target.files)} />
                      {files.length > 0 && (
                        <ol className="ref-list" aria-label={`Fotos de referencia seleccionadas (máximo ${MAX_VIDEO_REFERENCES})`}>
                          {files.map((item, index) => (
                            <li className="ref-item" key={item.id}>
                              <img src={item.url} alt={`Referencia ${index + 1}`} />
                              <span className="ref-index" aria-hidden="true">{index + 1}</span>
                              <button type="button" aria-label={`Quitar foto ${index + 1}`} disabled={staging} onClick={() => removeAttachment(item.id)}>×</button>
                            </li>
                          ))}
                        </ol>
                      )}
                    </>
                  )}
                  <label className="select">
                    <span className="sr-only">Formato</span>
                    <select value={ratio} disabled={staging} onChange={(e) => setRatio(e.target.value)}>
                      <option>16:9</option>
                      <option>9:16</option>
                      <option>1:1</option>
                      <option>4:3</option>
                    </select>
                    <svg viewBox="0 0 10 6" aria-hidden="true"><path d="m1 1 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
                  </label>
                  {isVideo && (
                    <label className="select">
                      <span className="sr-only">Duración</span>
                      <select value={duration} disabled={staging} onChange={(e) => setDuration(e.target.value)}>
                        {VIDEO_DURATIONS.map((seconds) => <option key={seconds} value={seconds}>{seconds} s</option>)}
                      </select>
                      <svg viewBox="0 0 10 6" aria-hidden="true"><path d="m1 1 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
                    </label>
                  )}
                  {isVideo && (
                    <label className="select">
                      <span className="sr-only">Resolución</span>
                      <select value={resolution} disabled={staging} aria-label="Resolución" onChange={(e) => { if (isVideoResolution(e.target.value)) setResolution(e.target.value); }}>
                        {VIDEO_RESOLUTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
                      </select>
                      <svg viewBox="0 0 10 6" aria-hidden="true"><path d="m1 1 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
                    </label>
                  )}
                  {isVideo && (
                    <label className="select select-audio">
                      <span className="sr-only">Audio</span>
                      <select value={audio ? "true" : "false"} disabled={staging} aria-label="Audio" onChange={(e) => setAudio(e.target.value === "true")}>
                        <option value="true">Con audio</option>
                        <option value="false">Sin audio</option>
                      </select>
                      <svg viewBox="0 0 10 6" aria-hidden="true"><path d="m1 1 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
                    </label>
                  )}
                </div>
                <button className="btn-generate" type="submit" disabled={submitting}>
                  {submitting ? "GENERANDO…" : "GENERAR"}
                  <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 9 9 3M4 3h5v5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
              </div>
              {message && <p className="form-msg" role="status" aria-live="polite">{message}</p>}
            </div>
            <p className="chat-composer-note">Sin confirmación no se reintenta solo: consulta el estado o el Historial.</p>
          </form>
        </main>
      </div>

      <LoginDialog
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
        onAuthenticated={() => setAuthenticated(true)}
      />
    </>
  );
}
