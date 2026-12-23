import { CheckIcon, Loader2, MicIcon, SendIcon, SquareIcon, XIcon } from "lucide-react";
import { Button } from "@/components";
import type { VoiceInput } from "@/hooks/useVoiceInput";

/** Press to speak, press again to stop. Works the same in every mode. */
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
      title={on ? "Stop listening (⌘⇧M)" : "Speak your question: the words appear as you talk (⌘⇧M)"}
      disabled={busy}
      onClick={onToggle}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : on ? <SquareIcon className="h-3.5 w-3.5 fill-current" /> : <MicIcon className="h-4 w-4" />}
    </Button>
  );
}

/** Live transcript line, shown while the mic is on. */
export function VoiceBar({ voice, canSend, onStop, onSend }: { voice: VoiceInput; canSend: boolean; onStop: () => void; onSend: () => void }) {
  if (!voice.active && !voice.error) return null;
  const listening = voice.state === "listening";
  const clock = `${Math.floor(voice.seconds / 60)}:${String(voice.seconds % 60).padStart(2, "0")}`;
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
        <p id="voice-text" aria-live="polite" className={voice.text ? "whitespace-pre-wrap break-words" : "text-muted-foreground"}>
          {voice.text || (voice.state === "starting" ? "Opening the microphone…" : listening ? "Listening… speak now" : voice.active ? "Finishing…" : "")}
        </p>
        {voice.error && <p className="text-red-300">{voice.error}</p>}
      </div>
      {voice.active ? (
        <div className="flex shrink-0 items-center gap-1">
          <Button id="voice-cancel" size="icon" variant="ghost" className="h-6 w-6" title="Discard what was heard" onClick={voice.cancel}>
            <XIcon className="h-3.5 w-3.5" />
          </Button>
          <Button id="voice-stop" size="icon" variant="outline" className="h-6 w-6" disabled={!listening} title="Stop and keep the text, so you can edit it" onClick={onStop}>
            <CheckIcon className="h-3.5 w-3.5" />
          </Button>
          <Button id="voice-send" size="icon" className="h-6 w-6" disabled={!listening || !canSend} title="Stop and send (↵)" onClick={onSend}>
            <SendIcon className="h-3.5 w-3.5" />
          </Button>
        </div>
      ) : (
        <Button size="icon" variant="ghost" className="h-6 w-6 shrink-0" title="Close" onClick={voice.clearError}>
          <XIcon className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  );
}
