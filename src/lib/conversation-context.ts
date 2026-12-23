// What a new question carries from its conversation: short conversations are sent
// whole; longer ones as a summary of the older turns plus the latest turns word
// for word. The summary is written in the background after each answer (see
// conversation-summary.ts), so asking never waits for it.
import type { Message } from "@/types";

const KEY = "beast_summaries_v1";
const MAX_SAVED = 40;
const KEEP_RECENT = 4; // messages = the last 2 questions with their answers
const MAX_WHOLE_MESSAGES = 6;
const MAX_WHOLE_CHARS = 12_000;
const MAX_MESSAGE_CHARS = 6_000;

export interface ConversationSummary {
  id: string;
  text: string;
  covers: number; // how many messages, from the start, the summary includes
}

const text = (m: Message) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content));
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + " …" : s);

function load(): ConversationSummary[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "[]");
  } catch {
    return [];
  }
}

function save(list: ConversationSummary[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX_SAVED)));
  } catch {
    /* best effort: turns without a summary are shortened instead */
  }
}

export const getSummary = (id?: string | null) => (id ? load().find((s) => s.id === id) : undefined);
export const saveSummary = (s: ConversationSummary) => save([s, ...load().filter((x) => x.id !== s.id)]);
export const removeSummaries = (ids: string[] | "all") => save(ids === "all" ? [] : load().filter((s) => !ids.includes(s.id)));

/** The older messages that should be summarised (none while the conversation is short). */
export function olderMessages(history: Message[]): Message[] {
  if (history.length <= KEEP_RECENT) return [];
  const chars = history.reduce((n, m) => n + text(m).length, 0);
  if (history.length <= MAX_WHOLE_MESSAGES && chars <= MAX_WHOLE_CHARS) return [];
  return history.slice(0, -KEEP_RECENT);
}

/** Turns the summary doesn't cover yet, shortened. */
export const shorten = (messages: Message[]) =>
  messages
    .map((m) => `${m.role === "user" ? "User asked" : "Answer"}: ${clip(text(m).replace(/\s+/g, " ").trim(), m.role === "user" ? 400 : 700)}`)
    .join("\n");

/** The conversation as it is sent with a new question. */
export function conversationContext(history: Message[], conversationId?: string | null): Message[] {
  const older = olderMessages(history);
  const recent = history.slice(older.length).map((m) => ({ ...m, content: clip(text(m), MAX_MESSAGE_CHARS) })) as Message[];
  if (!older.length) return recent;
  const saved = getSummary(conversationId);
  const covered = saved && saved.covers <= older.length ? saved.covers : 0;
  const summary = [covered ? saved!.text : "", shorten(older.slice(covered))].filter(Boolean).join("\n");
  return [
    { role: "user", content: `[Summary of the earlier part of this conversation]\n${summary}` },
    { role: "assistant", content: "Understood. I'll use that as context." },
    ...recent,
  ] as Message[];
}
