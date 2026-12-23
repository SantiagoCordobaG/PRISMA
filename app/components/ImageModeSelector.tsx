"use client";

import { IMAGE_MODES, type ImageMode } from "../../lib/image";

const LABELS: Record<ImageMode, string> = {
  text: "Texto",
  reference: "Desde una foto",
};

type Props = {
  value: ImageMode;
  onChange: (value: ImageMode) => void;
  disabled?: boolean;
  className?: string;
};

/** Selector explícito del submodo de imagen: Texto o Desde una foto. */
export default function ImageModeSelector({ value, onChange, disabled, className }: Props) {
  return (
    <div
      className={"video-mode-selector image-mode-selector" + (className ? ` ${className}` : "")}
      role="group"
      aria-label="Modo de imagen"
    >
      {IMAGE_MODES.map((item) => {
        const active = item === value;
        return (
          <button
            key={item}
            type="button"
            className={"video-mode-tab" + (active ? " is-active" : "")}
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onChange(item)}
          >
            {LABELS[item]}
          </button>
        );
      })}
    </div>
  );
}
