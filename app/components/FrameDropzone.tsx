"use client";

import { useRef, useState } from "react";
import { validateImageFile } from "./image-prep";

type Props = {
  label: string;
  previewUrl?: string | null;
  disabled?: boolean;
  onFile: (file: File) => string | null | void;
  /** Si se aporta, recibe todos los archivos soltados para detectar lotes. */
  onFiles?: (files: File[]) => void;
  onRemove?: () => void;
  onError?: (message: string) => void;
  idSuffix?: string;
  placeholder?: string;
  helpId?: string;
};

/**
 * Zona discontinua de fotograma: clic, selector y arrastrar/soltar con
 * vista previa, reemplazo, eliminación y validación previa al uso.
 */
export default function FrameDropzone({ label, previewUrl, disabled, onFile, onFiles, onRemove, onError, idSuffix, placeholder, helpId }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [localError, setLocalError] = useState("");
  const off = Boolean(disabled);
  const suffix = idSuffix ?? (label === "Fotograma inicial" ? "start" : "end");
  const inputId = `frame-input-${suffix}`;
  const labelId = `frame-label-${suffix}`;

  const acceptFile = (file: File | undefined | null) => {
    if (!file || off) return;
    const invalid = validateImageFile(file);
    if (invalid) {
      setLocalError(invalid);
      onError?.(invalid);
      return;
    }
    const problem = onFile(file);
    if (typeof problem === "string" && problem) {
      setLocalError(problem);
      onError?.(problem);
      return;
    }
    setLocalError("");
  };

  const onInput = (list: FileList | null) => {
    const selected = Array.from(list ?? []);
    if (onFiles) {
      // En Imagen el padre valida y anuncia un único error (igual que al pegar).
      if (selected.length > 0) onFiles(selected);
    } else {
      acceptFile(selected[0] ?? null);
    }
    if (inputRef.current) inputRef.current.value = "";
  };

  return (
    <div className="frame-field">
      <span className="frame-label" id={labelId}>{label}</span>
      <div
        className={
          "frame-dropzone" +
          (previewUrl ? " is-filled" : "") +
          (dragging ? " is-dragover" : "") +
          (off ? " is-disabled" : "")
        }
        role="group"
        aria-labelledby={labelId}
        aria-disabled={off || undefined}
        onDragOver={(event) => {
          if (off) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          if (!dragging) setDragging(true);
        }}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          setDragging(false);
        }}
        onDrop={(event) => {
          if (off) return;
          event.preventDefault();
          setDragging(false);
          const dropped = Array.from(event.dataTransfer.files ?? []);
          if (onFiles) {
            if (dropped.length > 0) onFiles(dropped);
          } else {
            acceptFile(dropped[0] ?? null);
          }
        }}
      >
        <button
          type="button"
          className="frame-drop"
          aria-label={previewUrl ? `Reemplazar ${label.toLowerCase()}` : `Añadir ${label.toLowerCase()}`}
          aria-describedby={helpId ? `${labelId} ${helpId}` : labelId}
          disabled={off}
          tabIndex={off ? -1 : 0}
          onClick={() => { if (!off) inputRef.current?.click(); }}
        >
          {previewUrl ? (
            <img src={previewUrl} alt={`Vista previa de ${label.toLowerCase()}`} />
          ) : (
            <span className="frame-placeholder">
              {off ? "Añade primero el fotograma inicial" : placeholder ?? "Arrastra una foto o pulsa para elegirla"}
            </span>
          )}
        </button>
        {previewUrl && onRemove && (
          <button
            type="button"
            className="frame-remove"
            aria-label={`Quitar ${label.toLowerCase()}`}
            disabled={off}
            tabIndex={off ? -1 : 0}
            onClick={onRemove}
          >
            ×
          </button>
        )}
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          hidden
          disabled={off}
          tabIndex={-1}
          onChange={(event) => onInput(event.target.files)}
        />
      </div>
      {localError && (
        <p className="frame-error" role="alert">
          {localError}
        </p>
      )}
    </div>
  );
}
