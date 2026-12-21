"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { validateImageFile } from "./image-prep";

export type FrameAttachment = { id: string; file: File; url: string };

export type SetFrameOptions = { clearEnd?: boolean };

/**
 * Dos fotogramas opcionales (inicial y final) con vista previa y revocación
 * limpia de object URLs al reemplazar, quitar, limpiar o desmontar.
 * Sin inicial no puede existir final: al quitar el inicial se limpia el final.
 */
export function useFrameAttachments() {
  const [start, setStartState] = useState<FrameAttachment | null>(null);
  const [end, setEndState] = useState<FrameAttachment | null>(null);
  const stateRef = useRef<{ start: FrameAttachment | null; end: FrameAttachment | null }>({ start: null, end: null });

  const commit = (next: { start: FrameAttachment | null; end: FrameAttachment | null }) => {
    stateRef.current = next;
    setStartState(next.start);
    setEndState(next.end);
  };

  useEffect(() => {
    return () => {
      if (stateRef.current.start) URL.revokeObjectURL(stateRef.current.start.url);
      if (stateRef.current.end) URL.revokeObjectURL(stateRef.current.end.url);
      stateRef.current = { start: null, end: null };
    };
  }, []);

  const makeAttachment = (file: File): FrameAttachment => ({
    id: `${file.name}-${file.size}-${crypto.randomUUID?.() ?? Math.random().toString(16)}`,
    file,
    url: URL.createObjectURL(file),
  });

  const setStart = useCallback((file: File, options?: SetFrameOptions): string | null => {
    const invalid = validateImageFile(file);
    if (invalid) return invalid;
    const current = stateRef.current;
    const attachment = makeAttachment(file);
    if (current.start) URL.revokeObjectURL(current.start.url);
    const clearEnd = Boolean(options?.clearEnd);
    if (clearEnd && current.end) URL.revokeObjectURL(current.end.url);
    commit({ start: attachment, end: clearEnd ? null : current.end });
    return null;
  }, []);

  const setEnd = useCallback((file: File): string | null => {
    if (!stateRef.current.start) return "Añade primero un fotograma inicial.";
    const invalid = validateImageFile(file);
    if (invalid) return invalid;
    const current = stateRef.current;
    const attachment = makeAttachment(file);
    if (current.end) URL.revokeObjectURL(current.end.url);
    commit({ start: current.start, end: attachment });
    return null;
  }, []);

  const removeStart = useCallback(() => {
    const current = stateRef.current;
    if (current.start) URL.revokeObjectURL(current.start.url);
    if (current.end) URL.revokeObjectURL(current.end.url);
    commit({ start: null, end: null });
  }, []);

  const removeEnd = useCallback(() => {
    const current = stateRef.current;
    if (current.end) URL.revokeObjectURL(current.end.url);
    commit({ start: current.start, end: null });
  }, []);

  const reset = useCallback(() => {
    const current = stateRef.current;
    if (current.start) URL.revokeObjectURL(current.start.url);
    if (current.end) URL.revokeObjectURL(current.end.url);
    commit({ start: null, end: null });
  }, []);

  const getState = useCallback(() => stateRef.current, []);

  return { start, end, setStart, setEnd, removeStart, removeEnd, reset, getState };
}
