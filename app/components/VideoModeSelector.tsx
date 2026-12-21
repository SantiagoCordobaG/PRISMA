"use client";

import { VIDEO_MODES, type VideoMode } from "../../lib/video";

const LABELS: Record<VideoMode, string> = {
  text: "Texto",
  frames: "Fotogramas",
  references: "Referencias",
};

type Props = {
  value: VideoMode;
  onChange: (value: VideoMode) => void;
  disabled?: boolean;
  className?: string;
};

/** Selector explícito del submodo de vídeo: Texto, Fotogramas o Referencias. */
export default function VideoModeSelector({ value, onChange, disabled, className }: Props) {
  return (
    <div
      className={"video-mode-selector" + (className ? ` ${className}` : "")}
      role="group"
      aria-label="Modo de vídeo"
    >
      {VIDEO_MODES.map((item) => {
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
