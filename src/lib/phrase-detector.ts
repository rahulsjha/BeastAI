// Cuts a live audio feed into phrases and reads each one while it is still being
// spoken, so its text is ready almost as soon as the speaker pauses.
// Time is counted in audio, not on the clock: the result is the same at any speed.

export const RATE = 16000;

const MIN_VOICED = 0.2; // shorter than this is a click or a cough
const PRE_SECS = 0.4; // audio kept from just before speech starts
const READ_AT_QUIET = 0.2; // likely the end: read it now, before being sure
const END_QUIET = 0.5; // the end of a phrase
const END_QUIET_OPEN = 1.3; // …when it stops mid-sentence ("consistent hashing and")
const NO_NEW_WORDS = 1.5; // noisy room, no silence: this long without new words is the end
const NO_NEW_WORDS_OPEN = 3; // …when it stops mid-sentence
const MAX_SECS = 25;

// Last words that mean the sentence isn't over yet.
const OPEN_END =
  /(,|\b(and|or|but|so|because|then|if|when|where|which|that|the|a|an|of|to|for|in|on|at|by|with|from|between|using|like|is|are|was|does|do|how|what|why|would|could|can|you|your|we|our|my|its|uh|um))[\s.…]*$/i;

interface Read {
  voiced: number;
  text: Promise<string | null>; // null = failed
}

interface Phrase {
  frames: Float32Array[];
  samples: number;
  voiced: number;
  echoed: number; // part of `voiced` that was the other source, heard again
  quiet: number;
  level: number;
  last: Read | null;
  reading: number;
  readAt: number; // length (s) at the last read
  text: string;
  textAt: number; // length (s) of the newest audio with a result
  changedAt: number; // length (s) when the words last changed
}

export interface PhraseEvents {
  read: (audio: Float32Array) => Promise<string>;
  onLive: (text: string) => void;
  onPhrase: (text: string) => void | Promise<void>;
  onError: (e: unknown) => void;
}

export class PhraseDetector {
  private phrase: Phrase | null = null;
  private pre: Float32Array[] = [];
  private noise: number;
  private queue: Promise<void> = Promise.resolve();
  private closed = false;

  /** `floor`: the quietest level that can be speech (a mic is noisier than a direct feed). */
  constructor(private on: PhraseEvents, private floor: number) {
    this.noise = floor / 2;
  }

  push(frame: Float32Array, echo = false) {
    if (this.closed) return;
    const secs = frame.length / RATE;
    let sum = 0;
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
    const rms = Math.sqrt(sum / frame.length);
    // The background level: drops quickly, rises slowly.
    this.noise += (rms - this.noise) * (rms < this.noise ? 0.3 : 0.004);
    let p = this.phrase;
    const speech = rms > Math.max(this.floor, this.noise * 2.5, p ? p.level * 0.12 : 0);

    if (!p) {
      this.pre.push(frame);
      while (this.pre.length > 1 && (this.pre.length - 1) * secs > PRE_SECS) this.pre.shift();
      if (!speech) return;
      p = this.phrase = {
        frames: this.pre, samples: this.pre.reduce((n, f) => n + f.length, 0), voiced: secs, echoed: echo ? secs : 0,
        quiet: 0, level: rms, last: null, reading: 0, readAt: 0, text: "", textAt: 0, changedAt: 0,
      };
      this.pre = [];
      return;
    }

    p.frames.push(frame);
    p.samples += frame.length;
    p.level = Math.max(rms, p.level * Math.pow(0.7, secs));
    if (speech) {
      p.voiced += secs;
      if (echo) p.echoed += secs;
      p.quiet = 0;
    } else p.quiet += secs;

    const length = p.samples / RATE;
    if (p.voiced >= MIN_VOICED && !this.isEcho(p)) {
      const gap = Math.min(2, Math.max(1, length * 0.5)); // longer phrases are re-read less often
      const ending = p.quiet >= READ_AT_QUIET && p.last?.voiced !== p.voiced;
      if (ending || (!p.quiet && !p.reading && length - p.readAt >= gap)) this.read(p);
    }
    if (!p.text && p.textAt > 4 && !p.reading) {
      // Sound without words (music, a fan): forget it.
      this.phrase = null;
      return;
    }
    const open = OPEN_END.test(p.text);
    const stuck = !!p.text && p.textAt - p.changedAt >= (open ? NO_NEW_WORDS_OPEN : NO_NEW_WORDS);
    if (p.quiet >= (open ? END_QUIET_OPEN : END_QUIET) || length >= MAX_SECS || stuck) this.finish(stuck);
  }

  /** Ends the current phrase now, without waiting for a pause. */
  flush() {
    if (this.phrase) this.finish(false);
  }

  /** Resolves when every finished phrase has been delivered. */
  drain() {
    return this.queue;
  }

  /** Forgets everything; nothing more is delivered. */
  close() {
    this.closed = true;
    this.phrase = null;
  }

  private isEcho(p: Phrase) {
    return p.echoed > p.voiced * 0.4;
  }

  private read(p: Phrase): Read {
    const audio = new Float32Array(p.samples);
    let o = 0;
    for (const f of p.frames) {
      audio.set(f, o);
      o += f.length;
    }
    const at = p.samples / RATE;
    p.readAt = at;
    p.reading++;
    const text = this.on.read(audio).then(
      (t) => {
        p.reading--;
        if (at > p.textAt) {
          if (t !== p.text) p.changedAt = at;
          p.text = t;
          p.textAt = at;
          if (this.phrase === p && !this.closed) this.on.onLive(t);
        }
        return t;
      },
      (e) => {
        p.reading--;
        if (!this.closed) this.on.onError(e);
        return null;
      }
    );
    return (p.last = { voiced: p.voiced, text });
  }

  private finish(useText: boolean) {
    const p = this.phrase!;
    this.phrase = null;
    if (p.voiced < MIN_VOICED || this.isEcho(p)) return;
    const result = useText ? Promise.resolve(p.text) : (p.last?.voiced === p.voiced ? p.last : this.read(p)).text;
    this.queue = this.queue.then(async () => {
      const text = (await result) ?? (await this.read(p).text) ?? p.text; // one retry, then what was already read
      if (this.closed) return;
      this.on.onLive("");
      if (text) await this.on.onPhrase(text);
    });
  }
}

const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
const pairsOf = (words: string[]) => (words.length < 2 ? words : words.slice(1).map((w, i) => `${words[i]} ${w}`));

/** True when most of what was heard is already in what the others said (their voice, through the mic). */
export function repeats(heard: string, said: string): boolean {
  const pairs = pairsOf(wordsOf(heard)); // pairs: single words like "what is a" are in every question
  const words = wordsOf(said);
  const known = new Set([...words, ...pairsOf(words)]);
  return pairs.length > 0 && pairs.filter((x) => known.has(x)).length >= pairs.length * 0.6;
}
