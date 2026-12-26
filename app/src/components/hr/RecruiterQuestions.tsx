import { useEffect, useRef, useState } from "react";
import { isAxiosError } from "axios";
import { ClipboardCopy, FileQuestion, Highlighter, ListChecks, Pin, RotateCcw, ScanLine, Sparkles } from "lucide-react";
import { toast } from "react-toastify";
import { assignedResume, loadInterviewPrep, type InterviewPrep } from "@/lib/api";
import InterviewResume from "./InterviewResume";
import "./recruiter-questions.css";

type Props = {
  candidateId: string;
  candidateName: string;
  jobTitle: string;
  stage: "HR" | "TR";
};

const fallbackMessages = {
  unavailable: "AI is unavailable. These questions use resume-based templates.",
  rate_limit: "The AI request limit was reached. These questions use resume-based templates.",
  configuration: "AI access needs attention. These questions use resume-based templates.",
  unverified: "AI citations couldn’t be verified. These questions use resume-based templates.",
};

function loadError(error: unknown, hasFile: boolean) {
  const status = isAxiosError(error) ? error.response?.status : undefined;
  if (status === 401 || status === 403) return "You no longer have access to this assignment.";
  if (status === 404) return "There’s no resume available for this application.";
  if (status === 422) return "We couldn’t find enough readable work or project details in this resume.";
  if (status === 503) return "The service is temporarily unavailable. Try again shortly.";
  return hasFile ? "We couldn’t generate questions with matching resume evidence." : "We couldn’t load this resume.";
}

export default function RecruiterQuestions({ candidateId, candidateName, jobTitle, stage }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const [file, setFile] = useState<Blob>();
  const [prep, setPrep] = useState<InterviewPrep>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const [generation, regenerate] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [preview, setPreview] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const active = preview ?? pinned;
  const questions = prep?.questions ?? [];
  const fallback = prep?.fallbackReason;
  const evidence = active === null ? "" : questions[active]?.evidence ?? "";

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    assignedResume(candidateId, stage, signal)
      .then(resume => { if (!signal.aborted) setFile(resume); })
      .catch(reason => { if (!signal.aborted) setError(loadError(reason, false)); });
    return () => controller.abort();
  }, [candidateId, stage, attempt]);

  useEffect(() => {
    if (!file) return;
    const controller = new AbortController();
    const { signal } = controller;
    const refreshing = generation > 0;
    loadInterviewPrep(candidateId, stage, signal, refreshing).then(result => {
      if (signal.aborted) return;
      if (result.regenerationFailed) {
        toast.info("Couldn’t generate a different set. Your saved questions are still here.");
        return;
      }
      setPreview(null);
      setPinned(null);
      setPrep(result);
      if (refreshing) {
        list.current?.scrollTo(0, 0);
        toast.success("New questions saved.");
      }
    }).catch(reason => {
      if (signal.aborted) return;
      const lostAccess = isAxiosError(reason) && [401, 403, 404].includes(reason.response?.status ?? 0);
      if (refreshing && !lostAccess) {
        toast.error("Couldn’t refresh questions. Your saved set is still available.");
        return;
      }
      setPrep(undefined);
      if (lostAccess) setFile(undefined);
      setError(loadError(reason, true));
    }).finally(() => { if (!signal.aborted) setRetrying(false); });
    return () => controller.abort();
  }, [candidateId, stage, file, generation]);

  async function copyQuestions() {
    try {
      await navigator.clipboard.writeText(questions.map((q, i) => (i + 1) + ". " + q.question).join("\n\n"));
      toast.success("Interview questions copied.");
    } catch {
      toast.error("Clipboard access is unavailable. Select the questions to copy them.");
    }
  }

  const failure = <div className="iq-status" role="alert">
    <FileQuestion size={28}/><p>{error}</p>
    <button className="ro-link" onClick={() => { setError(""); setFile(undefined); regenerate(0); retry(n => n + 1); }}>
      <RotateCcw size={15}/>Try again
    </button>
  </div>;

  return <>
    <div className="iq-heading">
      <div>
        <h1 ref={heading} tabIndex={-1}>{candidateName}</h1>
        <p>{jobTitle} <span aria-hidden="true">·</span> {stage === "TR" ? "Technical" : "HR"} interview</p>
      </div>
      {!!questions.length && <button className="iq-copy" onClick={copyQuestions} aria-label="Copy questions">
        <ClipboardCopy size={16}/><span>Copy questions</span>
      </button>}
    </div>
    {!file && error ? failure : <div className="iq-columns">
      {file ? <InterviewResume file={file} resumeText={prep?.resumeText ?? ""} evidence={evidence}
        scanning={retrying || (!prep && !error)}/> : <div className="iq-status" role="status">Opening resume…</div>}
      <section className="iq-questions" aria-labelledby="iq-questions-title">
        <header className="iq-toolbar">
          {fallback ? <ListChecks size={19} aria-hidden="true"/> : <Sparkles size={19} aria-hidden="true"/>}
          <h2 id="iq-questions-title">{fallback ? "Suggested questions" : "AI questions"}</h2>
          {!!questions.length && <span className="iq-count">{questions.length}</span>}
          {prep && <button className="iq-regenerate" disabled={retrying} title="Generate and save a new set of questions"
            onClick={() => { setRetrying(true); regenerate(n => n + 1); }}>
            <RotateCcw size={14}/>{retrying ? "Generating…" : "Try again"}
          </button>}
        </header>
        {error ? failure : !prep ? <div className="iq-generating" role="status">
          <p><ScanLine size={17}/>{file ? "Loading interview questions…" : "Preparing interview…"}</p>
          {[1,2,3,4].map(n => <div key={n} aria-hidden="true"><i/><i/><i/></div>)}
        </div> : <>
          {retrying ? <p className="iq-hint" role="status">Generating a new set. You can still use these questions.</p> :
          fallback ? <div className="iq-hint iq-fallback">
            <span role="status">{fallbackMessages[fallback]}</span>
          </div> : <p className="iq-hint">
            <Highlighter size={15}/><span className="iq-mouse">Hover to highlight evidence. Click to pin it.</span>
            <span className="iq-touch">Tap a question to highlight its evidence.</span>
          </p>}
          <ol className="iq-list" ref={list}>
            {questions.map((q, i) => <li key={i}>
              <button className="iq-question" data-active={active === i} aria-pressed={pinned === i}
                aria-describedby={"iq-quote-" + i}
                onPointerEnter={e => { if (e.pointerType === "mouse") setPreview(i); }}
                onPointerMove={e => { if (e.pointerType === "mouse" && preview !== i) setPreview(i); }}
                onPointerLeave={() => setPreview(null)}
                onFocus={e => { if (e.currentTarget.matches(":focus-visible")) setPreview(i); }}
                onBlur={() => setPreview(null)}
                onClick={() => { setPinned(pinned === i ? null : i); setPreview(null); }}>
                <span className="iq-index" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
                <span><strong>{q.topic}</strong>{q.question}</span>
                <Pin className="iq-pin" size={16} aria-hidden="true"/>
              </button>
              <span id={"iq-quote-" + i} className="sr-only">Resume evidence — {q.evidence}</span>
            </li>)}
          </ol>
        </>}
      </section>
    </div>}
  </>;
}
