import { memo, useEffect, useState } from "react";
import { DownloadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { loadMermaid, repairMermaid } from "@/lib/markdown/mermaid-repair";
import { CopyButton } from "./copy-button";

// A diagram is drawn once, when its text is complete, and then remembered: it is
// not redrawn while the rest of the answer streams in, and scrolling over it
// scrolls the answer (the library's own viewer zooms on scroll instead).

const isDark = () =>
  document.documentElement.classList.contains("dark") || !!window.matchMedia?.("(prefers-color-scheme: dark)").matches;

// High-contrast connection lines, readable labels, more spacing; per theme so
// lines stay clearly visible on dark and light panels.
function settings(dark: boolean) {
  const c = dark
    ? { bg: "#1c1f26", node: "#262b36", border: "#a5b4fc", text: "#f3f4f6", line: "#e5e7eb", label: "#111318", note: "#3b3420" }
    : { bg: "#ffffff", node: "#eef2ff", border: "#4f46e5", text: "#111827", line: "#1f2937", label: "#ffffff", note: "#fff7d6" };
  return {
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    theme: "base",
    themeVariables: {
      background: c.bg,
      primaryColor: c.node,
      primaryTextColor: c.text,
      primaryBorderColor: c.border,
      secondaryColor: c.node,
      tertiaryColor: c.node,
      lineColor: c.line,
      textColor: c.text,
      edgeLabelBackground: c.label,
      clusterBkg: c.bg,
      clusterBorder: c.border,
      // sequence diagrams
      actorBkg: c.node,
      actorBorder: c.border,
      actorTextColor: c.text,
      actorLineColor: c.line,
      signalColor: c.line,
      signalTextColor: c.text,
      labelBoxBkgColor: c.node,
      labelBoxBorderColor: c.border,
      noteBkgColor: c.note,
      noteTextColor: c.text,
      noteBorderColor: c.border,
      fontSize: "14px",
    },
    flowchart: { curve: "basis", nodeSpacing: 45, rankSpacing: 60, padding: 12, htmlLabels: true },
    sequence: { mirrorActors: false, messageMargin: 40, boxMargin: 8 },
  };
}

type Drawn = { svg: string; width: number } | { failed: true };
const drawn = new Map<string, Drawn>();
const drawing = new Map<string, Promise<Drawn>>();
const MAX_KEPT = 60;
let ids = 0;

const whenIdle = () =>
  new Promise<void>((r) =>
    "requestIdleCallback" in window ? requestIdleCallback(() => r(), { timeout: 400 }) : setTimeout(r, 30)
  );

function draw(key: string, code: string, dark: boolean): Promise<Drawn> {
  let job = drawing.get(key);
  if (!job) {
    job = (async (): Promise<Drawn> => {
      try {
        const good = await repairMermaid(code);
        await whenIdle(); // don't interrupt a scroll that is under way
        const mermaid = await loadMermaid();
        mermaid.initialize(settings(dark));
        const { svg } = await mermaid.render(`diagram-${++ids}`, good);
        return { svg, width: Number(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+)/.exec(svg)?.[1]) || 600 };
      } catch {
        return { failed: true };
      }
    })().then((result) => {
      drawn.set(key, result);
      drawing.delete(key);
      if (drawn.size > MAX_KEPT) drawn.delete(drawn.keys().next().value!);
      return result;
    });
    drawing.set(key, job);
  }
  return job;
}

const box = "my-4 rounded-xl border border-input/50 p-3";

/** `complete` is false while the diagram's text is still arriving. */
export const Diagram = memo(function Diagram({ code, complete }: { code: string; complete: boolean }) {
  const dark = isDark();
  const key = `${dark}|${code}`;
  const [, redraw] = useState(0);
  const result = complete ? drawn.get(key) : undefined;

  useEffect(() => {
    if (!complete || drawn.has(key)) return;
    let gone = false;
    void draw(key, code, dark).then(() => !gone && redraw((n) => n + 1));
    return () => {
      gone = true;
    };
  }, [complete, key, code, dark]);

  if (!result) {
    return (
      <div data-diagram="waiting" className={`${box} flex h-56 items-center justify-center text-sm text-muted-foreground`}>
        Drawing diagram…
      </div>
    );
  }
  if ("failed" in result) {
    return (
      <div data-diagram="failed" className={box}>
        <p className="mb-2 text-xs text-muted-foreground">This diagram couldn't be drawn. Its text:</p>
        <pre className="text-xs">{code}</pre>
      </div>
    );
  }
  const download = () => {
    const url = URL.createObjectURL(new Blob([result.svg], { type: "image/svg+xml" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "diagram.svg";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div data-diagram="ready" className={box}>
      <div className="flex justify-end gap-1">
        <Button variant="ghost" size="icon" className="h-6 w-6" title="Download as SVG" onClick={download}>
          <DownloadIcon className="h-4 w-4" />
        </Button>
        <CopyButton content={code} />
      </div>
      {/* Fits the panel; a very wide diagram stays readable and scrolls sideways here. */}
      <div className="overflow-x-auto overflow-y-hidden">
        <div
          className="mx-auto [&>svg]:!h-auto [&>svg]:!w-full [&>svg]:!max-w-none"
          style={{ width: "100%", maxWidth: result.width, minWidth: Math.min(result.width, result.width * 0.7) }}
          dangerouslySetInnerHTML={{ __html: result.svg }}
        />
      </div>
    </div>
  );
});
