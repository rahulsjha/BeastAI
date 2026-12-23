import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useApp } from "@/contexts";
import { openMic } from "@/lib/default-mic";
import { transcribe } from "@/lib/fast-voice";
import { isNoiseTranscript } from "@/lib/functions/transcript-filter";
import { PhraseDetector, RATE, repeats } from "@/lib/phrase-detector";

export type VoiceState = "off" | "starting" | "listening" | "finishing";
/** Who is speaking: you (microphone) or the others (the computer's audio). */
export type VoiceSource = "you" | "meeting";
export type VoiceInput = ReturnType<typeof useVoiceInput>;

// Through speakers, the mic hears the meeting a moment later: that is an echo, not you.
const ECHO_MS = 450;
const MEETING_LOUD = 0.006;
// The timing check misses some echoes when the computer is busy. So right after the
// meeting spoke, the mic's words are also compared with what was said there.
const ECHO_CHECK_MS = 5000;
const ECHO_WAIT_MS = 600; // gives the meeting's own text time to arrive

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

function toRate(input: Float32Array, from: number): Float32Array {
  if (from === RATE) return new Float32Array(input);
  const ratio = from / RATE;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * ratio);
    const b = Math.max(a + 1, Math.min(input.length, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = a; j < b; j++) sum += input[j];
    out[i] = sum / (b - a);
  }
  return out;
}

function fromBase64(data: string): Float32Array {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const pcm = new Int16Array(bytes.buffer);
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] / 32768;
  return out;
}

const loudness = (frame: Float32Array) => {
  let sum = 0;
  for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
  return Math.sqrt(sum / (frame.length || 1));
};

interface Session {
  you: PhraseDetector;
  meeting: PhraseDetector;
  release: (() => void)[];
  meetingLoudAt: number;
  meetingFrameAt: number;
  meetingLive: string; // what the meeting is saying now
  meetingSaid: { text: string; at: number }[]; // …and said in the last seconds
}

/**
 * Live listening: one press hears the microphone and the computer's audio
 * (everyone in the call). Each phrase is delivered as soon as the speaker
 * pauses, and it keeps listening until it is stopped.
 */
export function useVoiceInput(opts: { onPhrase: (text: string, from: VoiceSource) => void }) {
  const { selectedSttProvider, allSttProviders, selectedAudioDevices } = useApp();
  const [state, setState] = useState<VoiceState>("off");
  const [live, setLive] = useState<{ text: string; from: VoiceSource } | null>(null); // being said now
  const [level, setLevel] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [hears, setHears] = useState<Record<VoiceSource, boolean>>({ you: false, meeting: false });
  const [note, setNote] = useState<string | null>(null); // one of the two can't be heard
  const [error, setError] = useState<string | null>(null);

  const session = useRef<Session | null>(null);
  const onPhrase = useRef(opts.onPhrase);
  onPhrase.current = opts.onPhrase;
  const stt = useRef({ selected: selectedSttProvider, all: allSttProviders });
  stt.current = { selected: selectedSttProvider, all: allSttProviders };
  const chosenMic = useRef(selectedAudioDevices?.input);
  chosenMic.current = selectedAudioDevices?.input;

  const isEcho = (s: Session, text: string) =>
    Date.now() - s.meetingLoudAt < ECHO_CHECK_MS && repeats(text, [...s.meetingSaid.map((m) => m.text), s.meetingLive].join(" "));

  const detector = (from: VoiceSource, floor: number) =>
    new PhraseDetector(
      {
        read: (audio) => transcribe(audio, stt.current),
        onLive: (text) => {
          const s = session.current;
          if (from === "meeting" && s && text) s.meetingLive = text;
          setError(null);
          if (from === "you" && s && isEcho(s, text)) return;
          setLive((now) => (text ? { text, from } : now?.from === from ? null : now));
        },
        onPhrase: async (text) => {
          const s = session.current;
          if (isNoiseTranscript(text)) return;
          if (s && from === "meeting") s.meetingSaid = [...s.meetingSaid.filter((m) => Date.now() - m.at < 20_000), { text, at: Date.now() }];
          if (s && from === "you" && Date.now() - s.meetingLoudAt < ECHO_CHECK_MS) {
            if (!isEcho(s, text)) await new Promise((r) => setTimeout(r, ECHO_WAIT_MS));
            if (isEcho(s, text) || session.current !== s) return;
          }
          onPhrase.current(text, from);
        },
        onError: (e) => setError("Couldn't read that, trying again… " + messageOf(e).slice(0, 120)),
      },
      floor
    );

  const release = (s: Session) => {
    s.release.splice(0).forEach((f) => f());
    setLevel(0);
    setHears({ you: false, meeting: false });
  };

  const hearMic = async (s: Session) => {
    // No echo cancellation: on a Mac it turns down the meeting's volume.
    const mic = await openMic(chosenMic.current, { echoCancellation: false, noiseSuppression: true, autoGainControl: true });
    if (session.current !== s) return mic.getTracks().forEach((t) => t.stop());
    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(mic);
    const node = ctx.createScriptProcessor(4096, 1, 1);
    node.onaudioprocess = (e) => {
      const frame = toRate(e.inputBuffer.getChannelData(0), ctx.sampleRate);
      s.you.push(frame, Date.now() - s.meetingLoudAt < ECHO_MS);
      setLevel(Math.min(1, loudness(frame) * 8));
    };
    source.connect(node);
    node.connect(ctx.destination); // outputs silence; needed for the node to run
    const awake = setInterval(() => ctx.state === "suspended" && void ctx.resume(), 500); // the webview can start it suspended
    void ctx.resume();
    s.release.push(() => {
      clearInterval(awake);
      node.onaudioprocess = null;
      node.disconnect();
      source.disconnect();
      mic.getTracks().forEach((t) => t.stop());
      void ctx.close().catch(() => undefined);
    });
    setHears((h) => ({ ...h, you: true }));
  };

  const hearMeeting = async (s: Session) => {
    const unlisten = await listen<string>("meeting-audio", (e) => {
      const frame = fromBase64(e.payload);
      s.meetingFrameAt = Date.now();
      if (loudness(frame) > MEETING_LOUD) s.meetingLoudAt = Date.now();
      s.meeting.push(frame);
    });
    const stopIt = () => {
      unlisten();
      void invoke("stop_meeting_audio").catch(() => undefined);
    };
    try {
      await invoke("start_meeting_audio");
    } catch (e) {
      unlisten();
      throw e;
    }
    if (session.current !== s) return stopIt();
    s.release.push(stopIt);
    // If the audio feed pauses, the phrase is over.
    const idle = setInterval(() => Date.now() - s.meetingFrameAt > 900 && s.meeting.flush(), 300);
    s.release.push(() => clearInterval(idle));
    setHears((h) => ({ ...h, meeting: true }));
  };

  const start = useCallback(async () => {
    if (session.current) return;
    const s: Session = { you: detector("you", 0.008), meeting: detector("meeting", 0.004), release: [], meetingLoudAt: 0, meetingFrameAt: 0, meetingLive: "", meetingSaid: [] };
    session.current = s;
    setError(null);
    setNote(null);
    setLive(null);
    setSeconds(0);
    setState("starting");
    const startedAt = Date.now();
    const clock = setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 500);
    s.release.push(() => clearInterval(clock));
    const ready = () => session.current === s && setState("listening");
    // Both at once; whichever is ready first is used right away.
    const [mic, meeting] = await Promise.allSettled([hearMic(s).then(ready), hearMeeting(s).then(ready)]);
    if (session.current !== s) return;
    const micError =
      mic.status === "rejected" &&
      (mic.reason?.name === "NotAllowedError"
        ? "Microphone is blocked. Allow Beast in System Settings → Privacy & Security → Microphone."
        : "Microphone unavailable: " + messageOf(mic.reason));
    const inBrowser = !!(window as any).__PLUELY_WEBTEST__;
    const meetingError =
      meeting.status === "rejected" &&
      (inBrowser
        ? "Meeting audio needs the desktop app."
        : "Can't hear the meeting. Allow Beast in System Settings → Privacy & Security → Screen & System Audio Recording, then reopen it. " +
          messageOf(meeting.reason).slice(0, 120));
    if (micError && meetingError) {
      session.current = null;
      release(s);
      setState("off");
      setError(micError);
    } else setNote(micError || (inBrowser ? null : meetingError) || null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Stops listening; what was being said is still delivered. */
  const stop = useCallback(async () => {
    const s = session.current;
    if (!s) return;
    setState("finishing");
    release(s);
    s.you.flush();
    s.meeting.flush();
    await Promise.all([s.you.drain(), s.meeting.drain()]);
    if (session.current !== s) return;
    session.current = null;
    setLive(null);
    setState("off");
  }, []);

  /** Stops listening and drops what was being said. */
  const cancel = useCallback(() => {
    const s = session.current;
    session.current = null;
    if (s) {
      s.you.close();
      s.meeting.close();
      release(s);
    }
    setLive(null);
    setError(null);
    setNote(null);
    setState("off");
  }, []);

  /** Sends what is being said now, without waiting for the pause. */
  const flush = useCallback(() => {
    session.current?.you.flush();
    session.current?.meeting.flush();
  }, []);

  useEffect(() => cancel, [cancel]);

  const clearError = () => {
    setError(null);
    setNote(null);
  };
  return { state, active: state !== "off", live, hears, level, seconds, note, error, start, stop, cancel, flush, clearError };
}
