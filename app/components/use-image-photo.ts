"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { validateImageFile } from "./image-prep";

export type ImagePhoto = { file: File; url: string };

/**
 * Una sola foto de origen para Imagen–Desde una foto, con vista previa y
 * revocación limpia de la object URL al reemplazar, quitar o desmontar.
 */
export function useImagePhoto() {
  const [photo, setPhotoState] = useState<ImagePhoto | null>(null);
  const stateRef = useRef<ImagePhoto | null>(null);

  const commit = (next: ImagePhoto | null) => {
    stateRef.current = next;
    setPhotoState(next);
  };

  useEffect(() => {
    return () => {
      if (stateRef.current) URL.revokeObjectURL(stateRef.current.url);
      stateRef.current = null;
    };
  }, []);

  const setPhoto = useCallback((file: File): string | null => {
    const invalid = validateImageFile(file);
    if (invalid) return invalid;
    const current = stateRef.current;
    const next: ImagePhoto = { file, url: URL.createObjectURL(file) };
    if (current) URL.revokeObjectURL(current.url);
    commit(next);
    return null;
  }, []);

  const remove = useCallback(() => {
    const current = stateRef.current;
    if (current) URL.revokeObjectURL(current.url);
    commit(null);
  }, []);

  const getState = useCallback(() => stateRef.current, []);

  return { photo, setPhoto, remove, getState };
}
