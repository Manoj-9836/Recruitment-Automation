import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { Check, CodeXml, FileQuestion, LockKeyhole, RefreshCw } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { fetchJobCodingQuestions, prepareJobQuestions, regenerateJobCodingQuestions, saveCodingSelection } from "@/lib/api";
import type { JobCodingQuestions } from "@/types/recruitment";
import "./job-questions.css";

export function QuestionProgress({ label }: { label: string }) {
  return (
    <div className="jq-loading" role="status">
      <FileQuestion size={20} aria-hidden="true" />
      <span>{label}</span>
      <i aria-hidden="true" />
    </div>
  );
}

function message(error: unknown) {
  const detail = axios.isAxiosError(error) ? error.response?.data?.detail : null;
  return typeof detail === "string" ? detail : "Could not update the questions. Reload and try again.";
}

export default function JobQuestions({ jobId }: { jobId: string }) {
  const [bank, setBank] = useState<JobCodingQuestions>();
  const [selection, setSelection] = useState<string[]>([]);
  const [busy, setBusy] = useState("Loading assessment questions…");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    fetchJobCodingQuestions(jobId).then(data => {
      if (!active) return;
      setBank(data);
      setSelection(data.questions.map(q => q.id));
    }).catch(err => {
      if (active) setError(message(err));
    }).finally(() => {
      if (active) setBusy("");
    });
    return () => { active = false; };
  }, [jobId, reload]);

  async function update(action: "prepare" | "regenerate" | "save") {
    if (!bank || busy) return;
    setBusy(action === "save" ? "Saving selection…" : action === "regenerate" ? "Generating new coding options…" : "Generating missing questions…");
    setError("");
    setNotice("");
    try {
      const data = action === "prepare" ? await prepareJobQuestions(jobId)
        : action === "regenerate" ? await regenerateJobCodingQuestions(jobId)
        : await saveCodingSelection(jobId, bank.version, selection);
      setBank(data);
      setSelection(data.questions.map(q => q.id));
      requestAnimationFrame(() => {
        const row = list.current?.children[action === "regenerate" ? data.questions.length : 0];
        row?.scrollIntoView({ block: "start" });
      });
      setNotice(action === "regenerate" ? "New options are ready. Your saved questions are still active." : "Assessment questions saved.");
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy("");
    }
  }

  const saved = bank?.questions ?? [];
  const changed = selection.length !== saved.length || saved.some(q => !selection.includes(q.id));
  const pool = bank?.locked ? saved : [...saved, ...(bank?.alternatives ?? [])];
  const retry = error && (
    <p className="form-error" role="alert">{error} <button type="button" className="underline" onClick={() => {
      setError(""); setBusy("Reloading questions…"); setReload(r => r + 1);
    }}>Reload</button></p>
  );

  return (
    <section className="jq-strip">
      <div>
        <h2>Assessment questions</h2>
        {bank && <p>{bank.missing.length ? "Some tests need questions before candidates can start."
          : bank.locked ? "Locked after the first candidate started."
          : "Everyone gets the same questions in a shuffled order."}</p>}
      </div>
      {!open && (busy ? <QuestionProgress label={busy} /> : retry)}
      {bank && (bank.missing.length ? (
        <button className="ink-button" disabled={!!busy} onClick={() => void update("prepare")}>Prepare questions</button>
      ) : bank.hasCoding ? (
        <Dialog open={open} onOpenChange={value => {
          if (busy) return;
          setOpen(value);
          setSelection(saved.map(q => q.id));
          setNotice("");
        }}>
          <DialogTrigger className="paper-button">
            {bank.locked ? <LockKeyhole size={15} /> : <CodeXml size={16} />}
            {bank.locked ? "View" : "Select"} coding questions ({saved.length})
          </DialogTrigger>
          <DialogContent className="jq-dialog" showCloseButton={!busy}>
            <header>
              <DialogTitle>Coding questions</DialogTitle>
              <DialogDescription>{bank.locked ? "Candidates have started. These questions are locked."
                : "Choose one to three problems. Regenerating replaces the alternatives and resets unsaved choices."}</DialogDescription>
            </header>
            <div className="jq-options" ref={list}>
              {pool.map((question, index) => (
                <article key={question.id} data-picked={selection.includes(question.id)}>
                  <label>
                    <input type="checkbox" disabled={bank.locked || !!busy}
                      checked={selection.includes(question.id)}
                      onChange={event => {
                        setNotice("");
                        setSelection(event.target.checked ? [...selection, question.id] : selection.filter(id => id !== question.id));
                      }} />
                    <strong>{question.title}</strong>
                    <small>{index < saved.length ? "Saved" : "Alternative"}</small>
                  </label>
                  <p>{question.prompt}</p>
                  <details>
                    <summary>Examples and grading rubric</summary>
                    {question.test_cases.map((example, i) => (
                      <pre key={i}>Input{"\n"}{example.input}{"\n"}Expected output{"\n"}{example.output}</pre>
                    ))}
                    <p>{question.rubric}</p>
                  </details>
                </article>
              ))}
            </div>
            <footer>
              {busy ? <QuestionProgress label={busy} /> : retry || <p role="status">{notice ||
                (selection.length > 3 ? "Deselect a problem to keep at most three." :
                  !selection.length ? "Select at least one problem." : `${selection.length} selected · Maximum 3`)}</p>}
              {!bank.locked && <div>
                <button className="paper-button" disabled={!!busy} onClick={() => void update("regenerate")}>
                  <RefreshCw size={14} /> Regenerate coding questions
                </button>
                <button className="ink-button" disabled={!changed || !!busy || !selection.length || selection.length > 3}
                  onClick={() => void update("save")}><Check size={15} /> Save selection</button>
              </div>}
            </footer>
          </DialogContent>
        </Dialog>
      ) : <span className="green-stamp">Questions ready</span>)}
    </section>
  );
}
