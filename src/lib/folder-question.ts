// Debug mode: does this question ask about code in a folder on this Mac?
// If so Claude opens the folder, fixes a copy of the code and runs its tests.

const PLACE = "downloads?|desktop|documents?";
const KIND = "folders?|director(?:y|ies)|repos?|repositor(?:y|ies)|codebase|project";
const VERB =
  "open|read|access|go(?:ing)? (?:in)?to|look|check|find|analy[sz]e|debug|fix|run|test|scan|review|see|explain|correct|validate|solve|use";

const PATTERNS = [
  /(?:^|[\s"'`(])(?:~|\/Users\/[^/\s]+)\/[^\s"'`)]+/, // a path
  new RegExp(`\\b(?:${PLACE})\\s*(?:folder|director|->|→|>|/)`, "i"), // "downloads folder", "downloads -> app"
  new RegExp(`\\b(?:in|from|inside|under|on|open|access|check|read)\\s+(?:my|the)?\\s*(?:device(?:'s)?\\s+)?(?:downloads|desktop)\\b`, "i"),
  new RegExp(`\\b(?:${VERB})\\b.{0,60}\\b(?:my|this|the|that)\\s+(?:[\\w.-]+\\s+){0,4}(?:${KIND})\\b`, "i"), // "fix the invoice project"
  new RegExp(`\\b(?:${KIND})\\s+(?:called|named)\\b`, "i"),
];
// "How would you debug the project build in general?" is an interview question, not a request to open files.
const GENERAL = /\b(?:in general|how (?:do|would|can|should) (?:you|i|we|one)|what is|what are|difference between)\b/i;

export function asksAboutFolder(question: string): boolean {
  const [path, place, where, ...loose] = PATTERNS.map((p) => p.test(question));
  return path || place || where || (loose.some(Boolean) && !GENERAL.test(question));
}

/** Starts a chunk that replaces everything shown so far (progress lines, then the answer). */
export const START_OVER = "\f";

export const addChunk = (shown: string, chunk: string) =>
  chunk.startsWith(START_OVER) ? chunk.slice(START_OVER.length) : shown + chunk;
