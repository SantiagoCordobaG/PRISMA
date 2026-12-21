"use client";

import type { ReferenceAttachment } from "./use-reference-attachments";
import { MAX_VIDEO_REFERENCES } from "../../lib/generation-limits";

type Props = {
  files: ReferenceAttachment[];
  disabled?: boolean;
  onRemove: (id: string) => void;
};

// Miniaturas numeradas y removibles de la portada (reutilizables por el chat).
export default function ReferenceList({ files, disabled, onRemove }: Props) {
  if (!files.length) return null;
  return (
    <ol className="ref-list" aria-label={`Fotos de referencia seleccionadas (máximo ${MAX_VIDEO_REFERENCES})`}>
      {files.map((item, index) => (
        <li className="ref-item" key={item.id}>
          <img src={item.url} alt={`Referencia ${index + 1}`} />
          <span className="ref-index" aria-hidden="true">{index + 1}</span>
          <button type="button" aria-label={`Quitar foto ${index + 1}`} disabled={disabled} onClick={() => onRemove(item.id)}>×</button>
        </li>
      ))}
    </ol>
  );
}
