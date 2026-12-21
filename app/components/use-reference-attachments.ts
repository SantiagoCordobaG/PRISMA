"use client";

import { useEffect, useRef, useState } from "react";
import { validateImageFile } from "./image-prep";
import { MAX_VIDEO_REFERENCES } from "../../lib/generation-limits";

export type ReferenceAttachment = { id: string; file: File; url: string };

export type AddReferencesResult = { added: number; invalid: string; overLimit: boolean };

/**
 * Un solo manejo de adjuntos y miniaturas para la portada (reutilizable por el chat):
 * cupo atómico por tanda, validación antes de gastar plaza y revocación de
 * URLs fuera del render y del actualizador de estado.
 */
export function useReferenceAttachments(limit = MAX_VIDEO_REFERENCES) {
  const [files, setFiles] = useState<ReferenceAttachment[]>([]);
  const filesRef = useRef<ReferenceAttachment[]>([]);
  filesRef.current = files;

  // Sin fugas: las miniaturas se revocan al desmontar.
  useEffect(() => {
    return () => {
      for (const item of filesRef.current) URL.revokeObjectURL(item.url);
    };
  }, []);

  const add = (incoming: File[]): AddReferencesResult => {
    const added: ReferenceAttachment[] = [];
    let invalid = "";
    let overLimit = 0;
    // Valida cada archivo antes de consumir cupo: un inválido no bloquea al siguiente.
    for (const f of incoming) {
      const problem = validateImageFile(f);
      if (problem) { invalid = problem; continue; }
      // filesRef da el cupo vigente aunque lleguen tandas en el mismo tick.
      if (filesRef.current.length + added.length >= limit) { overLimit += 1; continue; }
      added.push({
        id: `${f.name}-${f.size}-${crypto.randomUUID?.() ?? Math.random().toString(16)}`,
        file: f,
        url: URL.createObjectURL(f),
      });
    }
    if (added.length) {
      const next = [...filesRef.current, ...added];
      filesRef.current = next;
      setFiles(next);
    }
    return { added: added.length, invalid, overLimit: overLimit > 0 };
  };

  const remove = (id: string) => {
    // Revocación en el evento, nunca dentro del actualizador de estado.
    const target = filesRef.current.find((item) => item.id === id);
    if (target) URL.revokeObjectURL(target.url);
    const next = filesRef.current.filter((item) => item.id !== id);
    filesRef.current = next;
    setFiles(next);
  };

  const reset = () => {
    for (const item of filesRef.current) URL.revokeObjectURL(item.url);
    filesRef.current = [];
    setFiles([]);
  };

  return { files, add, remove, reset };
}
