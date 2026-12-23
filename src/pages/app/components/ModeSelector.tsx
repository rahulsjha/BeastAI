import { useApp } from "@/contexts";
import { useState } from "react";
import { MODES, MODE_ORDER, getAnswerStyle, setAnswerStyle, type AnswerStyle } from "@/config/modes";
import { cn } from "@/lib/utils";

/**
 * Segmented mode picker in the overlay header — four clickable pills. The input
 * now lives in its own row below, so the header has room for these. Picking a
 * mode reconfigures the model, voice, and system prompt in one tap.
 */
export const ModeSelector = () => {
  const { currentMode, applyMode } = useApp();
  const [, refresh] = useState(0);
  const style = getAnswerStyle(currentMode);
  const change = (next: Partial<AnswerStyle>) => {
    setAnswerStyle(currentMode, next);
    refresh((n) => n + 1);
    applyMode(currentMode); // re-apply so model + prompt switch now (typed, voice and screenshots)
  };
  const short = style.length === "short";
  const opus = style.model === "opus";
  const pill = "rounded-full border px-1.5 py-1 text-[10px] font-semibold whitespace-nowrap transition-colors";

  return (
    <div className="flex items-center gap-1 shrink-0">
    <div
      className="flex items-center gap-0.5 rounded-full border border-input/60 bg-background/50 p-0.5 shrink-0"
      role="tablist"
      aria-label="Interview mode"
    >
      {MODE_ORDER.map((key) => {
        const active = key === currentMode;
        return (
          <button
            key={key}
            role="tab"
            aria-selected={active}
            title={MODES[key].label}
            onClick={() => applyMode(key)}
            className={cn(
              "px-2 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap",
              active
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
            )}
          >
            {MODES[key].short}
          </button>
        );
      })}
    </div>
    {/* Every mode, remembered per mode: how long the answer is, and which model writes it */}
    <button
      id="answer-length"
      onClick={() => change({ length: short ? "full" : "short" })}
      title={short ? "Short answers (click for Full)" : "Full answers (click for Short)"}
      className={cn(pill, short ? "border-amber-400/60 bg-amber-400/15 text-amber-300" : "border-input/60 text-muted-foreground hover:text-foreground")}
    >
      {short ? "Short" : "Full"}
    </button>
    <button
      id="answer-model"
      onClick={() => change({ model: opus ? "fast" : "opus" })}
      title={opus ? "Claude Opus 5.5: strongest, starts slower (click for Fast)" : "Fast model: starts in about a second (click for Opus 5.5)"}
      className={cn(pill, opus ? "border-violet-400/60 bg-violet-400/15 text-violet-200" : "border-sky-400/60 bg-sky-400/15 text-sky-200")}
    >
      {opus ? "Opus 5.5" : "⚡ Fast"}
    </button>
    </div>
  );
};
