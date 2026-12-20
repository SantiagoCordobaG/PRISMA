"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type HistoryItem = {
  id: string;
  mode: string;
  prompt: string;
  createdAt: string;
  status: string;
};

type Props = {
  authenticated: boolean;
  onExpired: () => void;
  onSelect?: (item: HistoryItem) => void;
  compact?: boolean;
};

const PENDING = new Set(["submitting", "queued", "in_progress"]);
const STATUS_LABEL: Record<string, string> = {
  submitting: "Enviando…",
  queued: "En cola",
  in_progress: "Generando…",
  completed: "Guardado",
  failed: "Falló",
  unknown: "Desconocido",
};
const REFRESH_MS = 6000;

const formatDate = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("es-ES", { dateStyle: "medium", timeStyle: "short" }).format(date);
};

// Solo se acepta lo que encaja con el contrato; el resto se descarta.
const normalizeItem = (value: unknown): HistoryItem | null => {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !raw.id) return null;
  return {
    id: raw.id,
    mode: raw.mode === "video" || raw.mode === "image" ? raw.mode : "unknown",
    prompt: typeof raw.prompt === "string" ? raw.prompt : "",
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : "",
    status: typeof raw.status === "string" && raw.status in STATUS_LABEL ? raw.status : "unknown",
  };
};

// Portada del archivo guardado: solo la ruta relativa con sesión, sin enlaces firmados.
function HistoryThumb({ item }: { item: HistoryItem }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    if (typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "240px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);
  const src = `/api/history/file?id=${encodeURIComponent(item.id)}`;
  return (
    <div className="history-thumb" ref={ref}>
      {!visible ? (
        <span className="history-thumb-placeholder" aria-hidden="true" />
      ) : failed ? (
        <span className="history-thumb-fallback">Sin portada</span>
      ) : item.mode === "image" ? (
        <img src={src} alt={`Miniatura de ${item.prompt || "la imagen guardada"}`} loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <video
          src={`${src}#t=0.1`}
          preload="metadata"
          muted
          playsInline
          aria-label={`Fotograma del vídeo: ${item.prompt || "vídeo guardado"}`}
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}

export default function History({ authenticated, onExpired, onSelect, compact }: Props) {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const manualAbort = useRef<AbortController | null>(null);
  const quietAbort = useRef<AbortController | null>(null);
  const manualSeq = useRef(0);
  const quietSeq = useRef(0);
  const manualInFlight = useRef(false);
  const quietInFlight = useRef(false);
  const countRef = useRef(0);
  const onExpiredRef = useRef(onExpired);

  useEffect(() => { onExpiredRef.current = onExpired; }, [onExpired]);

  const hasPending = items.some((item) => PENDING.has(item.status));

  // kind: "manual" reinicia desde la primera página, "append" añade anteriores,
  // "quiet" refresca en segundo plano sin tocar la carga manual en curso.
  const load = useCallback(async (kind: "manual" | "append" | "quiet") => {
    if (!authenticated) return;
    const quiet = kind === "quiet";
    if (quiet) {
      if (manualInFlight.current || quietInFlight.current) return;
      quietInFlight.current = true;
      quietAbort.current?.abort();
      const controller = new AbortController();
      quietAbort.current = controller;
      const seq = ++quietSeq.current;
      try {
        const res = await fetch("/api/history?offset=0", {
          signal: controller.signal,
          cache: "no-store",
          credentials: "same-origin",
        });
        if (seq !== quietSeq.current) return;
        if (res.status === 401) { onExpiredRef.current(); return; }
        const data = await res.json().catch(() => ({}));
        // La respuesta puede llegar después de una carga manual: descartarla.
        if (seq !== quietSeq.current || manualInFlight.current) return;
        if (!res.ok || !Array.isArray(data.items)) return;
        const incoming = (data.items as unknown[]).map(normalizeItem).filter((item): item is HistoryItem => item !== null);
        setItems((prev) => {
          const ids = new Set(incoming.map((item) => item.id));
          const merged = incoming.concat(prev.filter((item) => !ids.has(item.id)));
          countRef.current = merged.length;
          return merged;
        });
        setLoaded(true);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        // Silencioso: un fallo de refresco no borra lo ya mostrado.
      } finally {
        if (seq === quietSeq.current) {
          quietInFlight.current = false;
          quietAbort.current = null;
        }
      }
      return;
    }

    manualAbort.current?.abort();
    const controller = new AbortController();
    manualAbort.current = controller;
    // Una respuesta silenciosa pendiente queda obsoleta al empezar la manual.
    quietSeq.current += 1;
    quietAbort.current?.abort();
    quietAbort.current = null;
    quietInFlight.current = false;
    const seq = ++manualSeq.current;
    manualInFlight.current = true;
    setLoading(true);
    setError("");
    try {
      const offset = kind === "append" ? countRef.current : 0;
      const res = await fetch(`/api/history?offset=${offset}`, {
        signal: controller.signal,
        cache: "no-store",
        credentials: "same-origin",
      });
      if (seq !== manualSeq.current) return;
      if (res.status === 401) {
        onExpiredRef.current();
        setError("La sesión ha caducado. Inicia sesión de nuevo.");
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (seq !== manualSeq.current) return; // obsoleta tras leer el cuerpo
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "No se pudo cargar el historial.");
        return;
      }
      if (!Array.isArray(data.items)) {
        setError("El historial devolvió datos no válidos.");
        return;
      }
      const incoming = (data.items as unknown[]).map(normalizeItem).filter((item): item is HistoryItem => item !== null);
      setItems((prev) => {
        const base = kind === "append" ? prev : [];
        const seen = new Set(base.map((item) => item.id));
        const merged = base.concat(incoming.filter((item) => !seen.has(item.id)));
        countRef.current = merged.length;
        return merged;
      });
      setHasMore(data.hasMore === true);
      setLoaded(true);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (seq !== manualSeq.current) return;
      setError("No se pudo cargar el historial: revisa tu conexión.");
    } finally {
      if (seq === manualSeq.current) {
        manualInFlight.current = false;
        setLoading(false);
        manualAbort.current = null;
      }
    }
  }, [authenticated]);

  // Carga inicial y limpieza al salir o caducar la sesión.
  useEffect(() => {
    if (!authenticated) {
      manualAbort.current?.abort();
      quietAbort.current?.abort();
      manualAbort.current = null;
      quietAbort.current = null;
      manualInFlight.current = false;
      quietInFlight.current = false;
      manualSeq.current += 1;
      quietSeq.current += 1;
      countRef.current = 0;
      setItems([]);
      setHasMore(false);
      setLoaded(false);
      setLoading(false);
      setError("");
      return;
    }
    load("manual");
    return () => {
      manualAbort.current?.abort();
      quietAbort.current?.abort();
      manualAbort.current = null;
      quietAbort.current = null;
      manualInFlight.current = false;
      quietInFlight.current = false;
      manualSeq.current += 1;
      quietSeq.current += 1;
    };
  }, [authenticated, load]);

  // Reloj persistente mientras haya pendientes: sigue tras un fallo o una
  // interferencia manual; load("quiet") evita solapamientos.
  useEffect(() => {
    if (!authenticated || !loaded || !hasPending) return;
    const timer = window.setInterval(() => { void load("quiet"); }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [hasPending, loaded, authenticated, load]);

  // Tras aceptar o completar una generación, el generador pide refrescar sin reenviar nada.
  useEffect(() => {
    if (!authenticated) return;
    const onRefresh = () => { load("quiet"); };
    window.addEventListener("prisma:history-refresh", onRefresh);
    return () => window.removeEventListener("prisma:history-refresh", onRefresh);
  }, [authenticated, load]);

  if (!authenticated) return null;

  return (
    <section className={"history" + (compact ? " is-compact" : "")} id={compact ? undefined : "historial"} aria-labelledby={compact ? undefined : "history-title"}>
      <div className="history-head">
        <div className="history-copy">
          <h2 id="history-title">Historial compartido</h2>
          <p>Quienes tienen la contraseña de PRISMA pueden ver estos textos y archivos. No es la galería pública.</p>
        </div>
        <div className="history-actions">
          <button type="button" className="btn-ghost" onClick={() => load("manual")} disabled={loading}>
            Actualizar
          </button>
        </div>
      </div>

      {error && (
        <p className="history-error" role="alert">
          {error}{" "}
          <button type="button" className="history-retry" onClick={() => load("manual")} disabled={loading}>Reintentar</button>
        </p>
      )}

      {!loaded && !error && <p className="history-empty" aria-live="polite">Cargando historial…</p>}

      {loaded && items.length === 0 && !error && (
        <p className="history-empty">Todavía no hay generaciones en tu historial.</p>
      )}

      {items.length > 0 && (
        <ul className="history-list">
          {items.map((item) => {
            const pending = PENDING.has(item.status);
            const statusLabel = STATUS_LABEL[item.status] ?? "Desconocido";
            return (
              <li className="history-item" key={item.id}>
                {item.status === "completed" && <HistoryThumb item={item} />}
                <div className="history-item-head">
                  <span className="history-mode">{item.mode === "image" ? "Imagen" : item.mode === "video" ? "Vídeo" : "Contenido"}</span>
                  <span className={"history-status is-" + (STATUS_LABEL[item.status] ? item.status : "unknown")}>{statusLabel}</span>
                  <time className="history-date" dateTime={item.createdAt}>{formatDate(item.createdAt)}</time>
                </div>
                <p className="history-prompt">{item.prompt}</p>
                <div className="history-item-foot">
                  {onSelect && (
                    <button type="button" className="history-open" onClick={() => onSelect(item)}>
                      Abrir en el chat
                    </button>
                  )}{" "}
                  {item.status === "completed" ? (
                    <a className="history-open" href={`/api/history/file?id=${encodeURIComponent(item.id)}`} target="_blank" rel="noopener noreferrer">
                      Abrir guardado ↗
                    </a>
                  ) : pending ? (
                    <span className="history-pending-note">Resultado temporal: todavía no hay copia guardada.</span>
                  ) : (
                    <span className="history-pending-note">Sin archivo guardado.</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {hasMore && (
        <div className="history-more">
          <button type="button" className="btn-ghost" onClick={() => load("append")} disabled={loading}>
            {loading ? "Cargando…" : "Ver anteriores"}
          </button>
        </div>
      )}
    </section>
  );
}
