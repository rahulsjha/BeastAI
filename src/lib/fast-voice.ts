// Speech to text for live listening, chosen for speed: Nova-3 answers in about 0.3s.
import { invoke } from "@tauri-apps/api/core";
import type { TYPE_PROVIDER } from "@/types";
import { fetchSTT } from "@/lib/functions/stt.function";
import { cleanTranscript } from "@/lib/functions/transcript-filter";
import { floatArrayToWav } from "@/lib/utils";
import { blobToBase64 } from "@/lib/functions/common.function";
import { RATE } from "@/lib/phrase-detector";

// Terms the model should expect ("rate limiter", not "raid limiter"). They cost no time.
const TERMS = [
  "rate limiter", "load balancer", "consistent hashing", "sharding", "replication", "message queue", "idempotency", "CDN",
  "URL shortener", "microservices", "Kafka", "Redis", "PostgreSQL", "Kubernetes", "gRPC", "REST", "NoSQL", "CAP theorem",
  "mutex", "deadlock", "race condition", "linked list", "binary tree", "hash map", "Big O", "useEffect", "TypeScript",
];

export interface SttChoice {
  selected: { provider: string; variables: Record<string, string> };
  all: TYPE_PROVIDER[];
}

export async function transcribe(audio: Float32Array, { selected, all }: SttChoice): Promise<string> {
  const wav = floatArrayToWav(audio, RATE, "wav");
  const slow = async (id: string) => {
    const text = await fetchSTT({ provider: all.find((p) => p.id === id), selectedProvider: { ...selected, provider: id }, audio: wav });
    return /no transcription found/i.test(text) ? "" : cleanTranscript(text);
  };
  if (selected.provider !== "cloudflare-nova") return slow(selected.provider);
  const url = /https:[^"]+/.exec(all.find((p) => p.id === selected.provider)?.curl ?? "")?.[0];
  try {
    const data = await invoke<any>("transcribe_fast", {
      url: url + TERMS.map((t) => `&keyterm=${encodeURIComponent(t)}`).join(""),
      token: selected.variables.api_key ?? "",
      audio: await blobToBase64(wav),
    });
    const alternatives = data?.result?.results?.channels?.[0]?.alternatives;
    if (!alternatives) throw new Error(data?.errors?.[0]?.message ?? data?.error ?? "no result");
    return cleanTranscript(alternatives[0]?.transcript ?? "");
  } catch (e) {
    console.warn("Fast voice model failed, using Whisper:", e);
    return slow("cloudflare-whisper");
  }
}
