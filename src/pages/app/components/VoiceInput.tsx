import { Loader2, MicIcon, SendIcon, SquareIcon, XIcon } from "lucide-react";
import { Button } from "@/components";
import type { VoiceInput, VoiceSource } from "@/hooks/useVoiceInput";

const WHO: Record<VoiceSource, string> = { you: "You", meeting: "Meeting" };
export interface Heard {
  text: string;
  from: VoiceSource;
}

/** Press to listen, press again to stop. Works the same in every mode. */
export function MicButton({ id, voice, onToggle, small }: { id: string; voice: VoiceInput; onToggle: () => void; small?: boolean }) {
  const on = voice.state === "listening";
  const busy = voice.state === "starting" || voice.state === "finishing";
  return (
    <Button
      id={id}
      size="icon"
      variant={on ? "default" : "outline"}
      className={`shrink-0 cursor-pointer ${small ? "h-8 w-8" : "h-9 w-9"} ${on ? "bg-red-500 text-white hover:bg-red-600" : ""}`}
      aria-pressed={on}
      aria-label={on ? "Stop voice input" : "Start voice input"}
      title={on ? "Stop listening (⌘⇧M)" : "Listen to you and the meeting; questions are answered as they are asked (⌘⇧M)"}
      disabled={busy}
      onClick={onToggle}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : on ? <SquareIcon className="h-3.5 w-3.5 fill-current" /> : <MicIcon className="h-4 w-4" />}
    </Button>
  );
}

/** Shown while listening: who is speaking and what they are saying, live. */
export function VoiceBar({ voice, unsent, onSendUnsent, onDismiss }: { voice: VoiceInput; unsent: Heard | null; onSendUnsent: () => void; onDismiss: () => void }) {
  if (!voice.active && !voice.error && !unsent) return null;
  const clock = `${Math.floor(voice.seconds / 60)}:${String(voice.seconds % 60).padStart(2, "0")}`;
  const shown = voice.live ?? unsent;
  const idle =
    voice.state === "starting"
      ? "Starting…"
      : voice.state === "finishing"
        ? "Finishing…"
        : `Listening to ${voice.hears.you && voice.hears.meeting ? "you and the meeting" : voice.hears.meeting ? "the meeting" : "you"}…`;
  return (
    <div id="voice-bar" className="flex w-full min-w-0 items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/5 px-2 py-1.5 text-xs">
      {voice.active && (
        <>
          <span className="mt-1 flex h-4 shrink-0 items-center gap-0.5" aria-hidden>
            {[0.5, 1, 0.7].map((k, i) => (
              <span key={i} className="w-0.5 rounded-full bg-red-400 transition-[height] duration-100" style={{ height: `${3 + voice.level * k * 13}px` }} />
            ))}
          </span>
          <span className="mt-1 shrink-0 tabular-nums text-muted-foreground">{clock}</span>
        </>
      )}
      <div className="mt-1 max-h-24 min-w-0 flex-1 overflow-y-auto">
        <p id="voice-text" aria-live="polite" className={voice.live ? "break-words" : "break-words text-muted-foreground"}>
          {shown ? (
            <>
              <span className="font-medium">{WHO[shown.from]}:</span> {shown.text}
            </>
          ) : (
            voice.active && idle
          )}
        </p>
        {(voice.error || voice.note) && <p className="text-red-300">{voice.error ?? voice.note}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {(voice.live || unsent) && (
          <Button
            id="voice-send"
            size="icon"
            className="h-6 w-6"
            title={voice.live ? "Send now, without waiting for the pause" : "Not sent, because it isn't a question. Send it anyway"}
            onClick={voice.live ? voice.flush : onSendUnsent}
          >
            <SendIcon className="h-3.5 w-3.5" />
          </Button>
        )}
        <Button id="voice-cancel" size="icon" variant="ghost" className="h-6 w-6" title={voice.active ? "Stop, and drop what is being said" : "Close"} onClick={onDismiss}>
          <XIcon className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}
