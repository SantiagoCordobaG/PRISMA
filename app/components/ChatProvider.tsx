"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { MAX_PROMPT_CHARS, MAX_VIDEO_REFERENCES, promptLength } from "../../lib/generation-limits";
import type { VideoMode } from "../../lib/video";
import type { ImageMode } from "../../lib/image";
import { PrepError, SessionExpiredError, prepareReferenceImage, uploadReference } from "./image-prep";

export type TurnKind = "video" | "image";
export type TurnStatus = "sending" | "queued" | "in_progress" | "completed" | "failed" | "timeout" | "uncertain";

export type ChatTurn = {
  id: string;
  prompt: string;
  kind: TurnKind;
  ratio: string;
  status: TurnStatus;
  message: string;
  ticket: string | null;
  resultUrl: string | null;
  createdAt: number;
  resolution?: string;
  duration?: string;
  audio?: boolean;
  videoMode?: VideoMode;
  streamUrl?: string;
};

export type SubmitInput = {
  mode: TurnKind;
  prompt: string;
  ratio: string;
  duration: string;
  resolution: string;
  files: File[];
  videoMode?: VideoMode;
  audio?: boolean;
  startFrame?: File | null;
  endFrame?: File | null;
  imageMode?: ImageMode;
  imagePhoto?: File | null;
};

// Resultado discriminado: cada formulario decide si limpia, conserva o pide login.
export type SubmitOutcome =
  | { kind: "dispatched" }
  | { kind: "blocked"; message?: string }
  | { kind: "invalid"; message: string }
  | { kind: "failed"; message: string }
  | { kind: "session"; message: string };

export type ArchivedItem = { id: string; mode: string; prompt: string; status: string; createdAt?: string };

type ChatContextValue = {
  turns: ChatTurn[];
  submitting: boolean;
  authenticated: boolean | null;
  sessionError: string;
  selected: ArchivedItem | null;
  submit: (input: SubmitInput) => Promise<SubmitOutcome>;
  consult: (ticket: string) => void;
  openArchived: (item: ArchivedItem) => void;
  closeArchived: () => void;
  clear: () => void;
  refreshSession: () => Promise<void>;
  setAuthenticated: (value: boolean) => void;
  logout: () => Promise<{ ok: boolean; error?: string }>;
};

const MAX_MINUTES = 15;
const ChatContext = createContext<ChatContextValue | null>(null);

const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `t-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export function useChat() {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error("useChat debe usarse dentro de ChatProvider");
  return ctx;
}

export default function ChatProvider({ children }: { children: React.ReactNode }) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [authenticated, setAuthenticatedState] = useState<boolean | null>(null);
  const [sessionError, setSessionError] = useState("");
  const [selected, setSelected] = useState<ArchivedItem | null>(null);
  const submittingRef = useRef(false);
  const submitSeq = useRef(0);
  const epoch = useRef(0);
  const sessionSeq = useRef(0);
  const timers = useRef(new Map<string, number>());
  const aborts = useRef(new Map<string, AbortController>());
  const pollSeq = useRef(new Map<string, number>());
  const polling = useRef(new Set<string>());
  const mounted = useRef(true);

  const clear = useCallback(() => {
    epoch.current += 1;
    submitSeq.current += 1;
    pollSeq.current.clear();
    polling.current.clear();
    for (const timer of timers.current.values()) window.clearTimeout(timer);
    timers.current.clear();
    for (const controller of aborts.current.values()) controller.abort();
    aborts.current.clear();
    submittingRef.current = false;
    setSubmitting(false);
    setTurns([]);
    setSelected(null);
  }, []);

  const expire = useCallback(() => {
    clear();
    setAuthenticatedState(false);
    setSessionError("La sesión ha caducado. Inicia sesión de nuevo: no se ha reenviado nada.");
  }, [clear]);

  useEffect(() => {
    mounted.current = true;
    const currentAborts = aborts.current;
    const currentTimers = timers.current;
    return () => {
      mounted.current = false;
      epoch.current += 1;
      for (const timer of currentTimers.values()) window.clearTimeout(timer);
      for (const controller of currentAborts.values()) controller.abort();
      currentTimers.clear();
      currentAborts.clear();
    };
  }, []);

  const refreshSession = useCallback(async () => {
    const seq = ++sessionSeq.current;
    try {
      const res = await fetch("/api/session", { cache: "no-store", credentials: "same-origin" });
      const data = await res.json().catch(() => ({}));
      if (seq !== sessionSeq.current) return; // respuesta obsoleta tras login/logout
      setAuthenticatedState(Boolean(res.ok && data.authenticated));
    } catch {
      if (seq === sessionSeq.current) setAuthenticatedState(false);
    }
  }, []);

  useEffect(() => { void refreshSession(); }, [refreshSession]);

  const setAuthenticated = useCallback((value: boolean) => {
    sessionSeq.current += 1;
    setSessionError("");
    setAuthenticatedState(value);
    if (!value) clear();
  }, [clear]);

  const logout = useCallback(async () => {
    sessionSeq.current += 1;
    try {
      const res = await fetch("/api/session", { method: "DELETE" });
      if (!res.ok) {
        const error = "No se pudo cerrar la sesión en el servidor. Inténtalo de nuevo.";
        setSessionError(error);
        return { ok: false, error };
      }
      clear();
      setSessionError("");
      setAuthenticatedState(false);
      return { ok: true };
    } catch {
      const error = "No se pudo cerrar la sesión: sin conexión con el servidor.";
      setSessionError(error);
      return { ok: false, error };
    }
  }, [clear]);

  const patch = useCallback((id: string, changes: Partial<ChatTurn>) => {
    setTurns((prev) => prev.map((turn) => (turn.id === id ? { ...turn, ...changes } : turn)));
  }, []);

  const poll = useCallback(
    async (id: string, ticket: string, kind: TurnKind, startedAt: number, attempt: number, runEpoch: number) => {
      if (!mounted.current || epoch.current !== runEpoch) return;
      if (polling.current.has(ticket)) return;
      polling.current.add(ticket);
      const run = (pollSeq.current.get(id) ?? 0) + 1;
      pollSeq.current.set(id, run);
      try {
        if (Date.now() - startedAt > MAX_MINUTES * 60 * 1000) {
          patch(id, {
            status: "timeout",
            message: "La generación sigue pendiente. Puedes consultar el estado sin volver a enviarla.",
          });
          return;
        }
        const controller = new AbortController();
        aborts.current.set(id, controller);
        const res = await fetch(`/api/generate?ticket=${encodeURIComponent(ticket)}`, {
          signal: controller.signal,
          cache: "no-store",
          credentials: "same-origin",
        });
        aborts.current.delete(id);
        if (!mounted.current || epoch.current !== runEpoch) return;
        if (res.status === 401) {
          expire();
          return;
        }
        const data = await res.json().catch(() => ({}));
        if (epoch.current !== runEpoch) return;
        if (!res.ok) {
          patch(id, {
            status: "uncertain",
            message: typeof data.error === "string" ? data.error : "No se pudo consultar el estado. El ticket se conserva.",
          });
          if (res.status >= 500) window.dispatchEvent(new Event("prisma:history-refresh"));
          return;
        }
        if (data.status === "completed" && data.url) {
          const streamUrl = kind === "video" ? `/api/video/source?ticket=${encodeURIComponent(ticket)}` : undefined;
          patch(id, {
            status: "completed",
            resultUrl: String(data.url),
            ...(streamUrl ? { streamUrl } : {}),
            ticket: null,
            message: "Resultado temporal. Comprueba la copia guardada en el Historial.",
          });
          window.dispatchEvent(new Event("prisma:history-refresh"));
          return;
        }
        if (data.status === "queued" || data.status === "in_progress") {
          patch(id, {
            status: data.status,
            message: data.status === "queued" ? "En cola" : kind === "video" ? "Generando vídeo" : "Generando imagen",
          });
          const next = attempt + 1;
          const delay = Math.min(10000, 2000 + next * 1000);
          const timer = window.setTimeout(() => {
            timers.current.delete(id);
            void poll(id, ticket, kind, startedAt, next, runEpoch);
          }, delay);
          timers.current.set(id, timer);
          return;
        }
        patch(id, {
          status: "failed",
          message: typeof data.error === "string" ? data.error : "La generación terminó sin resultado.",
        });
      } catch (err) {
        aborts.current.delete(id);
        if (!mounted.current || epoch.current !== runEpoch) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        patch(id, {
          status: "uncertain",
          message: "No se pudo consultar el estado por un problema de red. El ticket se conserva: puedes consultarlo de nuevo.",
        });
      } finally {
        // Solo la consulta vigente libera su ticket; una cadena obsoleta no toca la guarda nueva.
        if (pollSeq.current.get(id) === run) polling.current.delete(ticket);
      }
    },
    [expire, patch]
  );

  const submit = useCallback(
    async (input: SubmitInput): Promise<SubmitOutcome> => {
      if (submittingRef.current) return { kind: "blocked" };
      const text = input.prompt.trim();
      if (!text) return { kind: "invalid", message: "Escribe una idea para continuar." };
      if (promptLength(input.prompt) > MAX_PROMPT_CHARS) {
        return { kind: "invalid", message: `El texto supera ${MAX_PROMPT_CHARS} caracteres: acórtalo para generar.` };
      }
      const isVideo = input.mode === "video";
      if (!isVideo && (input.files.length > 0 || input.startFrame || input.endFrame)) {
        return { kind: "invalid", message: "El modo Imagen solo admite texto o una foto de origen." };
      }
      if (isVideo && input.imagePhoto) {
        return { kind: "invalid", message: "El modo Vídeo no admite la foto de Imagen." };
      }
      let imagePhotoFile: File | null = null;
      if (!isVideo) {
        if (input.imageMode === "reference") {
          if (!input.imagePhoto) {
            return { kind: "invalid", message: "Añade una foto de origen para generar." };
          }
          imagePhotoFile = input.imagePhoto;
        } else if (input.imagePhoto) {
          return { kind: "invalid", message: "El modo Texto no admite foto de origen." };
        }
      }
      let referenceFiles: File[] = [];
      let frameFiles: File[] = [];
      if (isVideo) {
        if (input.videoMode === undefined) {
          // Compatibilidad histórica: 0 → texto, 1 → inicial, 2..10 → referencias.
          if (input.files.length > MAX_VIDEO_REFERENCES) {
            return { kind: "invalid", message: `Máximo ${MAX_VIDEO_REFERENCES} fotos por generación.` };
          }
          referenceFiles = input.files;
        } else if (input.videoMode === "text") {
          if (input.files.length > 0) return { kind: "invalid", message: "El modo Texto no admite fotos de referencia." };
          if (input.startFrame || input.endFrame) return { kind: "invalid", message: "El modo Texto no admite fotogramas." };
        } else if (input.videoMode === "frames") {
          if (input.files.length > 0) return { kind: "invalid", message: "El modo Fotogramas no admite fotos de referencia." };
          if (!input.startFrame) return { kind: "invalid", message: "Añade un fotograma inicial para generar." };
          frameFiles = input.endFrame ? [input.startFrame, input.endFrame] : [input.startFrame];
        } else {
          if (input.startFrame || input.endFrame) return { kind: "invalid", message: "El modo Referencias no admite fotogramas." };
          if (input.files.length === 0) {
            return { kind: "invalid", message: "Añade al menos una foto de referencia para generar." };
          }
          if (input.files.length > MAX_VIDEO_REFERENCES) {
            return { kind: "invalid", message: `Máximo ${MAX_VIDEO_REFERENCES} fotos por generación.` };
          }
          referenceFiles = input.files;
        }
      }
      submittingRef.current = true;
      setSubmitting(true);
      setSessionError("");
      const run = ++submitSeq.current;
      const id = uid();
      const runEpoch = epoch.current;
      const kind = input.mode;
      setTurns((prev) => [
        ...prev,
        {
          id,
          prompt: text,
          kind,
          ratio: input.ratio,
          status: "sending",
          message: "Enviando",
          ticket: null,
          resultUrl: null,
          createdAt: Date.now(),
          ...(isVideo
            ? {
                resolution: input.resolution,
                duration: input.duration,
                ...(typeof input.audio === "boolean" ? { audio: input.audio } : {}),
                ...(input.videoMode ? { videoMode: input.videoMode } : {}),
              }
            : {}),
        },
      ]);
      const release = () => {
        // Una guarda obsoleta no libera el envío más nuevo.
        if (submitSeq.current !== run) return;
        submittingRef.current = false;
        if (mounted.current) setSubmitting(false);
      };
      const controller = new AbortController();
      aborts.current.set(id, controller);
      try {
        const references: string[] = [];
        const frameReceipts: string[] = [];
        const uploaded: string[] = [];
        // Un archivo cada vez, en orden: inicial→final, referencias o foto de origen.
        const queue = isVideo && input.videoMode === "frames"
          ? frameFiles
          : imagePhotoFile
            ? [imagePhotoFile]
            : referenceFiles;
        for (const file of queue) {
          if (!mounted.current || epoch.current !== runEpoch) {
            aborts.current.delete(id);
            release();
            return { kind: "blocked" };
          }
          const blob = await prepareReferenceImage(file, controller.signal);
          uploaded.push(await uploadReference(blob, controller.signal));
        }
        if (isVideo && input.videoMode === "frames") frameReceipts.push(...uploaded);
        else references.push(...uploaded);
        if (!mounted.current || epoch.current !== runEpoch) {
          aborts.current.delete(id);
          release();
          return { kind: "blocked" };
        }
        const body = new FormData();
        body.append("mode", kind);
        body.append("prompt", text);
        body.append("ratio", input.ratio);
        if (kind === "image") {
          if (input.imageMode !== undefined) body.append("imageMode", input.imageMode);
          if (input.imageMode === "reference" && references[0]) body.append("reference", references[0]);
        }
        if (kind === "video") {
          body.append("duration", input.duration);
          body.append("resolution", input.resolution);
          if (input.videoMode !== undefined) body.append("videoMode", input.videoMode);
          if (typeof input.audio === "boolean") body.append("audio", String(input.audio));
          if (input.videoMode === "frames") {
            if (frameReceipts[0]) body.append("startFrame", frameReceipts[0]);
            if (frameReceipts[1]) body.append("endFrame", frameReceipts[1]);
          } else {
            for (const reference of references) body.append("reference", reference);
          }
        }
        const request = fetch("/api/generate", {
          method: "POST",
          headers: { "Idempotency-Key": uid() },
          body,
          signal: controller.signal,
        });
        // El POST facturable ya salió: se gestiona la respuesta sin bloquear al formulario.
        void (async () => {
          try {
            const res = await request;
            aborts.current.delete(id);
            if (!mounted.current || epoch.current !== runEpoch) return;
            if (res.status === 401) {
              expire();
              return;
            }
            const data = await res.json().catch(() => ({}));
            if (epoch.current !== runEpoch) return;
            if (!res.ok) {
              const base = typeof data.error === "string" ? data.error + " " : "";
              patch(id, {
                status: res.status >= 500 ? "uncertain" : "failed",
                message: base + (res.status >= 500
                  ? "No se pudo confirmar el envío. Consulta el Historial antes de reenviar."
                  : "No se pudo iniciar la generación."),
              });
              if (res.status >= 500) window.dispatchEvent(new Event("prisma:history-refresh"));
              return;
            }
            if (data.ticket) {
              const initialState = data.status === "in_progress" ? "in_progress" : "queued";
              patch(id, {
                ticket: String(data.ticket),
                status: initialState,
                message: initialState === "in_progress" ? (kind === "video" ? "Generando vídeo" : "Generando imagen") : "En cola",
              });
              window.dispatchEvent(new Event("prisma:history-refresh"));
              void poll(id, String(data.ticket), kind, Date.now(), 0, runEpoch);
              return;
            }
            if (data.url) {
              patch(id, { status: "completed", resultUrl: String(data.url), message: "Resultado listo." });
              window.dispatchEvent(new Event("prisma:history-refresh"));
              return;
            }
            patch(id, { status: "failed", message: "El servidor no devolvió un ticket de generación." });
          } catch (err) {
            aborts.current.delete(id);
            if (!mounted.current || epoch.current !== runEpoch) return;
            if (err instanceof DOMException && err.name === "AbortError") return;
            patch(id, {
              status: "uncertain",
              message: "No se pudo confirmar el envío por un problema de red. No se reintenta automáticamente: consulta el Historial antes de volver a generar.",
            });
          } finally {
            release();
          }
        })();
        return { kind: "dispatched" };
      } catch (err) {
        aborts.current.delete(id);
        if (!mounted.current || epoch.current !== runEpoch) return { kind: "blocked" };
        if (err instanceof DOMException && err.name === "AbortError") {
          release();
          return { kind: "blocked" };
        }
        if (err instanceof SessionExpiredError) {
          // Mismo cierre de sesión compartido que un 401 al generar; el borrador no se toca.
          expire();
          return { kind: "session", message: "La sesión ha caducado. Inicia sesión de nuevo: el borrador se conserva." };
        }
        const message = err instanceof PrepError
          ? err.message
          : "No se pudo preparar una foto de referencia. El borrador se conserva.";
        patch(id, { status: "failed", message });
        release();
        return { kind: "failed", message };
      }
    },
    [expire, patch, poll]
  );

  const consult = useCallback(
    (ticket: string) => {
      const turn = [...turns].reverse().find((item) => item.ticket === ticket);
      if (!turn || polling.current.has(ticket)) return;
      patch(turn.id, { status: "queued", message: "Consultando de nuevo…" });
      void poll(turn.id, ticket, turn.kind, Date.now(), 0, epoch.current);
    },
    [patch, poll, turns]
  );

  const openArchived = useCallback((item: ArchivedItem) => setSelected(item), []);
  const closeArchived = useCallback(() => setSelected(null), []);

  const value = useMemo<ChatContextValue>(
    () => ({
      turns, submitting, authenticated, sessionError, selected,
      submit, consult, openArchived, closeArchived, clear, refreshSession, setAuthenticated, logout,
    }),
    [turns, submitting, authenticated, sessionError, selected, submit, consult, openArchived, closeArchived, clear, refreshSession, setAuthenticated, logout]
  );

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}
