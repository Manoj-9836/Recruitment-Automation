import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FileText, Minus, Plus } from "lucide-react";
import { findEvidence } from "./resumeEvidence";

type Props = {
  file: Blob;
  resumeText: string;
  evidence: string;
  scanning: boolean;
};

export default function InterviewResume({ file, resumeText, evidence, scanning }: Props) {
  const pages = useRef<HTMLDivElement>(null);
  const viewer = useRef<HTMLDivElement>(null);
  const [spans, setSpans] = useState<HTMLElement[] | null>(null);
  const [plain, setPlain] = useState("");
  const [failed, setFailed] = useState(false);
  const [textMode, setTextMode] = useState(() => window.matchMedia("(max-width: 960px)").matches);
  const [zoom, setZoom] = useState(100);
  const isPdf = file.type.includes("pdf");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      if (!isPdf) {
        const text = await file.text();
        if (!signal.aborted) setPlain(text);
        return;
      }
      const { renderResumePdf } = await import("./renderResumePdf");
      if (signal.aborted || !pages.current) return;
      const runs = await renderResumePdf(file, pages.current, signal, () => setFailed(true));
      if (!signal.aborted) setSpans(runs);
    }
    load().catch(() => { if (!signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [file, isPdf]);

  const matches = useMemo(() => {
    if (!evidence || !spans) return [];
    return findEvidence(spans.map(span => span.textContent ?? ""), evidence);
  }, [evidence, spans]);

  // A multi-column PDF can have a different reading order in the browser.
  // Fall back to the exact source used for generation if the quote isn't contiguous.
  const useTranscript = !!evidence && spans !== null && !matches.length;
  const showText = !isPdf || failed || (textMode && !!resumeText) || useTranscript;
  const text = resumeText || plain;
  const start = evidence ? text.indexOf(evidence) : -1;

  useLayoutEffect(() => {
    const panel = viewer.current;
    if (!panel || !evidence) return;
    const restore: (() => void)[] = [];
    if (spans && !showText) {
      for (const { run, from, to } of matches) {
        const span = spans[run];
        const value = span.textContent ?? "";
        const mark = document.createElement("mark");
        mark.textContent = value.slice(from, to);
        span.replaceChildren(value.slice(0, from), mark, value.slice(to));
        restore.push(() => { span.textContent = value; });
      }
    }
    // Only scroll the resume. Moving the document would move the question
    // away from the pointer and trigger a second hover.
    function reveal() {
      if (!panel) return;
      const marks = panel.querySelectorAll("mark");
      if (!marks.length) return;
      const bounds = panel.getBoundingClientRect();
      const first = marks[0].getBoundingClientRect();
      const last = marks[marks.length - 1].getBoundingClientRect();
      const inView = first.top >= bounds.top + 12 && last.bottom <= bounds.bottom - 12;
      const fits = first.left >= bounds.left && first.right <= bounds.right;
      if (inView && fits) return;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      panel.scrollBy({
        top: inView ? 0 : first.top - bounds.top - panel.clientHeight * 0.35,
        left: fits ? 0 : first.left - bounds.left - 28,
        behavior: reduce ? "instant" : "smooth",
      });
    }
    const observer = new ResizeObserver(reveal);
    observer.observe(panel);
    return () => {
      observer.disconnect();
      for (const reset of restore) reset();
    };
  }, [matches, spans, evidence, showText, zoom]);

  return <section className="iq-resume" aria-labelledby="iq-resume-title">
    <header className="iq-toolbar">
      <FileText size={18} aria-hidden="true"/><h2 id="iq-resume-title">Resume</h2>
      {isPdf && !failed && resumeText && <button className="iq-toggle" type="button"
        disabled={useTranscript} onClick={() => setTextMode(!textMode)}>
        {useTranscript ? "Text view" : textMode ? "Show PDF" : "Text view"}
      </button>}
      {!showText && <div className="iq-zoom">
        <button aria-label="Zoom out" disabled={zoom <= 75} onClick={() => setZoom(zoom - 25)}><Minus size={15}/></button>
        <button aria-label="Fit resume to width" onClick={() => setZoom(100)}>{zoom}%</button>
        <button aria-label="Zoom in" disabled={zoom >= 200} onClick={() => setZoom(zoom + 25)}><Plus size={15}/></button>
      </div>}
    </header>
    <div className="iq-preview">
      <div className="iq-reader" ref={viewer} tabIndex={0} role="region" aria-label="Candidate resume">
        <div className="iq-pages" hidden={showText} style={{ width: zoom + "%" }} ref={pages}/>
        {showText && text && <div className="iq-transcript">
          {start < 0 ? text : <>{text.slice(0, start)}<mark>{evidence}</mark>{text.slice(start + evidence.length)}</>}
        </div>}
        {failed && !text && <p className="iq-status">The original file could not be displayed.</p>}
      </div>
      {(spans || plain) && !failed && <div className="iq-scan" data-scanning={scanning} data-paused={!!evidence} aria-hidden="true"/>}
    </div>
  </section>;
}
