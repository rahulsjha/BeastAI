// Live speech-to-text: words arrive while they are spoken.
//   Browser version: Chrome's on-device recognition (its speech pack downloads once).
//   Desktop app:     the macOS webview's recognition (Apple decides whether that
//                    runs on the device).
// startRecognizer returns null where neither exists; the caller then uses the
// cloud speech provider.

const LANG = "en-US";
const FINISH_MS = 300; // longest wait for the last words after stop (what is on screen is kept)
const START_MS = 2500;

export interface LiveRecognizer {
  /** Finishes: resolves once the last words have been delivered. */
  stop: () => Promise<void>;
  abort: () => void;
}

const api = (): any => (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
const isDesktop = () => !(window as any).__PLUELY_WEBTEST__;
// Terms the recognizer should expect, so "rate limiter" isn't heard as "raid limiter".
// Single words get a low weight: higher, it starts repeating them ("Kafka Kafka Kafka").
const TERMS = [
  "rate limiter", "load balancer", "API", "public API", "REST", "gRPC", "Kafka", "Redis", "PostgreSQL", "Kubernetes",
  "consistent hashing", "distributed cache", "sharding", "replication", "message queue", "idempotency", "CDN",
  "URL shortener", "microservices", "latency", "throughput", "mutex", "deadlock", "race condition", "process", "thread",
  "linked list", "binary tree", "hash map", "substring", "Big O", "React component", "useEffect", "effect hook",
  "TypeScript", "Python", "SQL", "NoSQL", "CAP theorem",
];

const options = { langs: [LANG], processLocally: true };

let ready: Promise<boolean> | null = null;

/** Checks for on-device recognition and downloads its speech pack if needed. */
export function prepareRecognizer(): Promise<boolean> {
  ready ??= (async () => {
    const R = api();
    if (!R) return false;
    // Chrome without on-device support would send the audio to Google: not used.
    if (typeof R.available !== "function") return isDesktop();
    try {
      let status = await R.available(options);
      if (status === "downloadable" || status === "downloading") {
        await R.install(options);
        status = await R.available(options);
      }
      return status === "available";
    } catch {
      return false;
    }
  })();
  return ready;
}

const joinText = (...parts: string[]) =>
  parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/(?<!\S)(\S+)(?: \1){2,}(?!\S)/gi, "$1"); // the same word 3+ times in a row is a recognizer slip

export async function startRecognizer(
  track: MediaStreamTrack,
  on: { onText: (done: string, live: string) => void; onFail: () => void }
): Promise<LiveRecognizer | null> {
  // Still downloading: don't make the user wait, use the cloud provider this time.
  const usable = await Promise.race([prepareRecognizer(), new Promise<boolean>((r) => setTimeout(() => r(false), 400))]);
  if (!usable) return null;
  const R = api();

  let before = ""; // text from recognitions that already ended
  let done = "";
  let live = "";
  let stopping = false;
  let dead = false;
  let quickEnds = 0;
  let ended: () => void = () => undefined;
  let rec: any;

  return new Promise<LiveRecognizer | null>((resolve) => {
    let started = false;
    const fail = () => {
      if (dead) return;
      dead = true;
      try {
        rec?.abort();
      } catch {
        /* already stopped */
      }
      ended();
      if (started) on.onFail();
      else resolve(null);
    };
    const handle: LiveRecognizer = {
      stop: () =>
        new Promise<void>((r) => {
          if (dead) return r();
          stopping = true;
          const timer = setTimeout(() => finish(), FINISH_MS);
          const finish = () => {
            clearTimeout(timer);
            dead = true;
            r();
          };
          ended = finish;
          try {
            rec.stop();
          } catch {
            finish();
          }
        }),
      abort: () => {
        dead = true;
        try {
          rec?.abort();
        } catch {
          /* already stopped */
        }
      },
    };

    const listen = () => {
      const startedAt = Date.now();
      rec = new R();
      rec.lang = LANG;
      rec.continuous = true;
      rec.interimResults = true;
      if ("processLocally" in rec) rec.processLocally = true;
      try {
        const Phrase = (window as any).SpeechRecognitionPhrase;
        if (Phrase && "phrases" in rec) rec.phrases = TERMS.map((t) => new Phrase(t, t.includes(" ") ? 2 : 1));
      } catch {
        /* not supported: works without the terms */
      }
      rec.onstart = () => {
        if (started || dead) return;
        started = true;
        clearTimeout(startTimer);
        resolve(handle);
      };
      rec.onresult = (e: any) => {
        if (dead) return;
        const finals: string[] = [];
        const interim: string[] = [];
        for (const r of Array.from(e.results) as any[]) (r.isFinal ? finals : interim).push(r[0].transcript);
        done = joinText(before, ...finals);
        live = joinText(...interim);
        on.onText(done, live);
      };
      rec.onerror = (e: any) => {
        // Silence isn't a failure: onend starts listening again.
        if (e.error !== "no-speech" && e.error !== "aborted" && !stopping) fail();
      };
      rec.onend = () => {
        if (dead) return;
        // Words not marked final yet are kept.
        before = joinText(done, live);
        done = before;
        live = "";
        if (stopping) return ended();
        // It can end by itself after a pause: keep going until the user stops.
        quickEnds = Date.now() - startedAt < 500 ? quickEnds + 1 : 0;
        if (quickEnds > 3) return fail();
        listen();
      };
      try {
        // Chrome takes the app's own mic track; the macOS webview opens the mic itself.
        if (typeof R.available === "function") rec.start(track);
        else rec.start();
      } catch {
        fail();
      }
    };
    const startTimer = setTimeout(() => !started && fail(), START_MS);
    listen();
  });
}
