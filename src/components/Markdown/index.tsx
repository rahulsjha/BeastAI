import React, { memo } from "react";
import { Streamdown, defaultRehypePlugins } from "streamdown";
import "katex/dist/katex.min.css";
import { openUrl } from "@tauri-apps/plugin-opener";
import { fixInlineMath } from "@/lib/markdown/inline-math";
import { Diagram } from "./Diagram";

interface MarkdownRendererProps {
  children: string;
  /** The text is still arriving (an unfinished diagram waits instead of failing). */
  isStreaming?: boolean;
}

// Fixed objects: a new one on every update would make every block redraw.
const THEMES: ["github-light", "github-dark"] = ["github-light", "github-dark"];
const CONTROLS = { table: true, code: true, mermaid: false };

type Part = { text: string } | { diagram: string; complete: boolean };

/** Splits an answer into text and diagrams. The last diagram may still be arriving. */
function splitDiagrams(markdown: string): Part[] {
  const parts: Part[] = [];
  let at = 0;
  for (const m of markdown.matchAll(/^[ \t]*```mermaid[ \t]*\n([\s\S]*?)(?:^[ \t]*```[ \t]*$|(?![\s\S]))/gm)) {
    parts.push({ text: markdown.slice(at, m.index) });
    parts.push({ diagram: m[1].trim(), complete: /\n[ \t]*```[ \t]*$/.test(m[0]) });
    at = m.index + m[0].length;
  }
  parts.push({ text: markdown.slice(at) });
  return parts;
}

// Memoized: earlier answers aren't redrawn while a new one streams in.
export const Markdown = memo(function Markdown({ children, isStreaming = false }: MarkdownRendererProps) {
  return splitDiagrams(fixInlineMath(children ?? "")).map((part, i) =>
    "diagram" in part ? (
      <Diagram key={i} code={part.diagram} complete={part.complete || !isStreaming} />
    ) : part.text.trim() ? (
      <Streamdown
        key={i}
        shikiTheme={THEMES}
        components={COMPONENTS as any}
        rehypePlugins={REHYPE_PLUGINS as any}
        controls={CONTROLS}
      >
        {part.text}
      </Streamdown>
    ) : null
  );
});

// Streamdown's default order is raw → sanitize → katex → harden, and harden
// strips KaTeX's class names, so math showed three times ("≈4\\approx 4≈4").
// Run KaTeX last so its markup and classes survive.
// Streamdown redraws a block only when its position in the text changed, but newer
// versions of harden drop the positions, which froze streamed text after a few
// words. Give every element one that grows with its content. (Code on more than one
// line is what it treats as a block or diagram, hence line 2 inside <pre>.)
function markChanges() {
  const mark = (node: any, parent?: any): number => {
    let size = 1 + (typeof node.value === "string" ? node.value.length : 0);
    for (const child of node.children ?? []) size += mark(child, node);
    if (node.type === "element") node.position = { start: { line: 1, column: 1 }, end: { line: parent?.tagName === "pre" ? 2 : 1, column: size } };
    return size;
  };
  return (tree: any) => void mark(tree);
}

const REHYPE_PLUGINS = [
  defaultRehypePlugins.raw,
  defaultRehypePlugins.sanitize,
  defaultRehypePlugins.harden,
  defaultRehypePlugins.katex,
  markChanges,
];

const COMPONENTS = {
  a: ({ children, href, ...props }: any) => {
    const handleClick = async (e: React.MouseEvent) => {
      e.preventDefault();
      if (href) {
        try {
          await openUrl(href);
        } catch (error) {
          console.error("Failed to open URL:", error);
        }
      }
    };

    return (
      <a
        href={href}
        className="text-gray-600 underline underline-offset-2 hover:text-gray-800 dark:text-gray-300 dark:hover:text-gray-100 cursor-pointer"
        onClick={handleClick}
        {...props}
      >
        {children}
      </a>
    );
  },
};
