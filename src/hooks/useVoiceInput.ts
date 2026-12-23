import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "@/contexts";
import { fetchSTT } from "@/lib";
import { getDefaultMic } from "@/lib/default-mic";
import { floatArrayToWav } from "@/lib/utils";
import { type LiveRecognizer, prepareRecognizer, startRecognizer } from "@/lib/live-recognizer";
import { cleanTranscript, isNoiseTranscript } from "@/lib/functions/transcript-filter";

export type VoiceState = "off" | "starting" | "listening" | "finishing";
/** Which box the words are written into. */
export type VoiceTarget = "main" | "followup";
export type VoiceInput = ReturnType<typeof useVoiceInput>;

const RATE = 16000;
// Words come from speech recognition on this computer (live-recognizer.ts). Where
// that isn't available, the clip is sent to the cloud speech provider instead:
// The clip being spoken is re-read this often, so words appear while you talk.
// Groq's free plan allows ~20 speech requests a minute, so it refreshes slower.
const REFRESH_MS = 900;
const REFRESH_GROQ_MS = 3200;
// A clip is finished at a pause once it is this long (or at the hard limit), so
// each request stays small however long you speak.
const CLIP_SECS = 8;
const CLIP_MAX_SECS = 20;
const PAUSE_SECS = 0.6;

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

const join = (...parts: string[]) => parts.map((p) => p.trim()).filter(Boolean).join(" ");
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface Session {
  target: VoiceTarget;
  base: string; // text already in the box when the mic was pressed
  done: string; // finished clips
  live: string; // the clip being spoken now
  frames: Float32Array[];
  samples: number;
  voiced: number; // seconds of speech in the current clip
  voicedRead: number; // `voiced` at the last request (no new speech = nothing to do)
  quiet: number;
  noise: number;
  capturing: boolean;
  cancelled: boolean;
  recognizer: LiveRecognizer | null;
  release: () => void;
  loop: Promise<void>;
}

/**
 * Manual voice input: press the mic, speak, and the words appear in the box as
 * you talk. Nothing is heard until the mic is pressed, and nothing is sent until
 * the user sends it.
 */
export function useVoiceInput(opts: { onText: (text: string, target: VoiceTarget) => void }) {
  const { selectedSttProvider, allSttProviders, selectedAudioDevices } = useApp();
  const [state, setState] = useState<VoiceState>("off");
  const [target, setTarget] = useState<VoiceTarget>("main");
  const [text, setText] = useState(""); // what was heard this time
  const [level, setLevel] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const session = useRef<Session | null>(null);
  const starting = useRef(0);
  const onText = useRef(opts.onText);
  onText.current = opts.onText;
  const stt = useRef({ selectedSttProvider, allSttProviders });
  stt.current = { selectedSttProvider, allSttProviders };
  const deviceId = selectedAudioDevices?.input?.id;

  const show = (s: Session) => {
    if (s.cancelled) return;
    const heard = join(s.done, s.live);
    setText(heard);
    onText.current(join(s.base, heard), s.target);
  };

  /** Reads the current clip; `finish` closes it and starts the next one. */
  const readClip = async (s: Session, finish: boolean) => {
    const count = s.frames.length;
    const voiced = s.voiced;
    if (!count || voiced < 0.15) return;
    const audio = new Float32Array(s.frames.slice(0, count).reduce((n, f) => n + f.length, 0));
    let o = 0;
    for (const f of s.frames.slice(0, count)) {
      audio.set(f, o);
      o += f.length;
    }
    const { selectedSttProvider: sel, allSttProviders: all } = stt.current;
    const raw = await fetchSTT({
      provider: all.find((p) => p.id === sel.provider),
      selectedProvider: sel,
      audio: floatArrayToWav(audio, RATE, "wav"),
    });
    let clip = cleanTranscript(raw ?? "");
    // Speech-to-text invents "Thank you." on near-silence; keep real short words.
    if (/no transcription found/i.test(clip) || (voiced < 0.6 && isNoiseTranscript(clip))) clip = "";
    s.voicedRead = voiced;
    if (finish) {
      s.done = join(s.done, clip);
      s.live = "";
      s.frames = s.frames.slice(count);
      s.samples = s.frames.reduce((n, f) => n + f.length, 0);
      s.voiced = Math.max(0, s.voiced - voiced);
      s.voicedRead = 0;
    } else if (clip) {
      s.live = clip;
    }
    show(s);
  };

  const run = async (s: Session) => {
    while (s.capturing) {
      await wait(/groq/.test(stt.current.selectedSttProvider.provider) ? REFRESH_GROQ_MS : REFRESH_MS);
      if (!s.capturing) return;
      const secs = s.samples / RATE;
      if (s.voiced < 0.15) {
        // Only silence so far: keep the last half second, drop the rest.
        while (s.frames.length > 1 && s.samples - s.frames[0].length > RATE / 2) s.samples -= s.frames.shift()!.length;
        continue;
      }
      const finish = (secs >= CLIP_SECS && s.quiet >= PAUSE_SECS) || secs >= CLIP_MAX_SECS;
      if (!finish && s.voiced === s.voicedRead) continue;
      try {
        await readClip(s, finish);
        if (!s.cancelled) setError(null);
      } catch (e) {
        // Keep the audio: the next pass reads it again.
        if (!s.cancelled) setError("Couldn't transcribe, retrying… " + (e instanceof Error ? e.message : String(e)).slice(0, 120));
        await wait(1500);
      }
    }
  };

  const start = useCallback(
    async (to: VoiceTarget, base = "") => {
      if (session.current || starting.current) return;
      const token = Date.now();
      starting.current = token;
      setError(null);
      setText("");
      setSeconds(0);
      setTarget(to);
      setState("starting");
      let stream: MediaStream | null = null;
      try {
        // No echo cancellation: it can remove quiet speech, and dictation doesn't need it.
        const audio = { echoCancellation: false, noiseSuppression: true, autoGainControl: true };
        stream =
          deviceId && deviceId !== "default"
            ? await navigator.mediaDevices.getUserMedia({ audio: { ...audio, deviceId: { exact: deviceId } } })
            : await getDefaultMic(audio);
        if (starting.current !== token) {
          stream.getTracks().forEach((t) => t.stop()); // cancelled while the mic was opening
          return;
        }
        const mic = stream;
        const ctx = new AudioContext();
        const source = ctx.createMediaStreamSource(mic);
        const node = ctx.createScriptProcessor(4096, 1, 1);
        const s: Session = {
          target: to, base, done: "", live: "", frames: [], samples: 0, voiced: 0, voicedRead: 0,
          quiet: 0, noise: 0.004, capturing: true, cancelled: false, recognizer: null, release: () => {}, loop: Promise.resolve(),
        };
        node.onaudioprocess = (e) => {
          if (!s.capturing) return;
          const input = e.inputBuffer.getChannelData(0);
          let sum = 0;
          for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
          const rms = Math.sqrt(sum / input.length);
          const secs = input.length / ctx.sampleRate;
          s.noise += (rms - s.noise) * (rms < s.noise ? 0.3 : 0.002);
          if (rms > Math.max(0.008, s.noise * 2.5)) {
            s.voiced += secs;
            s.quiet = 0;
          } else s.quiet += secs;
          const frame = toRate(input, ctx.sampleRate);
          s.frames.push(frame);
          s.samples += frame.length;
          // With on-device recognition the audio is only a safety copy: keep 30s.
          while (s.recognizer && s.samples > RATE * 30) s.samples -= s.frames.shift()!.length;
          setLevel(Math.min(1, rms * 8));
        };
        source.connect(node);
        node.connect(ctx.destination); // outputs silence; needed for the node to run
        const startedAt = Date.now();
        const timer = setInterval(() => {
          setSeconds(Math.floor((Date.now() - startedAt) / 1000));
          if (ctx.state === "suspended") void ctx.resume(); // the desktop webview can start it suspended
        }, 500);
        s.release = () => {
          s.capturing = false;
          clearInterval(timer);
          node.onaudioprocess = null;
          node.disconnect();
          source.disconnect();
          mic.getTracks().forEach((t) => t.stop());
          void ctx.close().catch(() => undefined);
          setLevel(0);
        };
        void ctx.resume();
        session.current = s;
        starting.current = 0;
        const useCloud = () => {
          s.recognizer = null;
          if (s.capturing) s.loop = run(s); // reads the audio kept since the last finished phrase
        };
        s.recognizer = await startRecognizer(mic.getAudioTracks()[0], {
          onText: (done, live) => {
            if (session.current !== s) return;
            if (done !== s.done) {
              s.frames = []; // this phrase is finished; its audio isn't needed any more
              s.samples = s.voiced = 0;
            }
            s.done = done;
            s.live = live;
            show(s);
          },
          onFail: useCloud,
        });
        if (session.current !== s || !s.capturing) return void s.recognizer?.abort();
        if (!s.recognizer) useCloud();
        setState("listening");
      } catch (e) {
        stream?.getTracks().forEach((t) => t.stop());
        if (starting.current !== token) return;
        starting.current = 0;
        setState("off");
        const denied = (e as any)?.name === "NotAllowedError";
        setError(denied ? "Microphone is blocked. Allow it in System Settings → Privacy & Security → Microphone." : "Microphone unavailable: " + (e instanceof Error ? e.message : String(e)));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deviceId]
  );

  /** Stops the mic, reads the last words and returns the whole text of the box. */
  const stop = useCallback(async (): Promise<string | null> => {
    const s = session.current;
    if (!s || !s.capturing) return null;
    setState("finishing");
    let failed: string | null = null;
    const local = s.recognizer;
    if (local) await local.stop(); // the last words arrive within a fraction of a second
    s.release();
    await s.loop;
    // On-device recognition heard speech but no words (some accents): read it once with the cloud provider.
    const missed = !!local && !join(s.done, s.live) && s.voiced > 0.8;
    if (!s.cancelled && (local ? missed : s.voiced !== s.voicedRead)) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await readClip(s, true);
          failed = null;
          break;
        } catch (e) {
          failed = "The last words couldn't be transcribed: " + (e instanceof Error ? e.message : String(e)).slice(0, 120);
          await wait(600);
        }
      }
    }
    if (s.cancelled) return null;
    show(s);
    session.current = null;
    setState("off");
    setError(failed);
    // On failure return nothing, so an incomplete question is never sent by itself.
    return failed ? null : join(s.base, s.done, s.live);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Stops the mic and puts back the text that was in the box before. */
  const cancel = useCallback(() => {
    starting.current = 0;
    const s = session.current;
    session.current = null;
    if (s) {
      s.cancelled = true;
      s.recognizer?.abort();
      s.release();
      onText.current(s.base, s.target);
    }
    setText("");
    setError(null);
    setState("off");
  }, []);

  // Get the recognizer ready, so the first press of the mic is quick too.
  useEffect(() => void prepareRecognizer(), []);

  useEffect(
    () => () => {
      starting.current = 0;
      if (session.current) {
        session.current.cancelled = true;
        session.current.recognizer?.abort();
        session.current.release();
        session.current = null;
      }
    },
    []
  );

  return { state, active: state !== "off", target, text, level, seconds, error, start, stop, cancel, clearError: () => setError(null) };
}
