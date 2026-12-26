import { motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import type {
  ProctorSignal,
  ScreeningAnalysis,
  ScreeningScorecard as ScreeningScorecardData,
} from "@/types/recruitment";
import "./screening-scorecard.css";

const signalLabels: Record<ProctorSignal["type"], string> = {
  noise: "High ambient audio level",
  multiple_people: "Multiple people detected",
  mobile_phone: "Mobile phone detected",
  tab_switch: "Test tab changed",
  fullscreen_exit: "Fullscreen exited",
};

const passedTestCases = (feedback?: string) =>
  feedback?.match(/(\d+)\s+of\s+(\d+)\s+test cases passed/i);

export default function ScreeningScorecard({
  status = "completed",
  scorecard,
  analysis,
  evaluationError,
  proctorSignals = [],
  candidateName,
  jobTitle,
  completedAt,
  variant = "default",
  onRetry,
  retrying = false,
  retryError,
}: {
  status?: "evaluating" | "completed" | "failed";
  scorecard: ScreeningScorecardData | null;
  analysis: ScreeningAnalysis | null;
  evaluationError?: string | null;
  proctorSignals?: ProctorSignal[];
  candidateName?: string;
  jobTitle?: string;
  completedAt?: string | null;
  variant?: "default" | "hr";
  onRetry?: () => void;
  retrying?: boolean;
  retryError?: string | null;
}) {
  if (status !== "completed" || !scorecard) {
    const failed = status === "failed";
    return (
      <section
        className={`rounded-xl border p-5 ${failed ? "border-red-200 bg-red-50" : "border-indigo-100 bg-indigo-50/60"}`}
        role="status"
      >
        <div className="flex items-center gap-3">
          {failed ? (
            <AlertTriangle className="text-red-600" size={20} />
          ) : (
            <Loader2 className="animate-spin text-indigo-600" size={20} />
          )}
          <div>
            {candidateName && <p className="mb-1 text-sm text-slate-600">{candidateName}</p>}
            <h3 className="font-bold text-slate-900">
              {failed ? "Evaluation could not be completed" : "Evaluation in progress"}
            </h3>
            <p className="mt-1 text-sm text-slate-600">
              {failed
                ? evaluationError || "Please contact the hiring team for help."
                : "Answers have been submitted. Scores and analysis will appear here when processing finishes."}
            </p>
          </div>
        </div>
        {failed && onRetry && (
          <div className="mt-4">
            <p className="mb-3 text-sm">Try again with the saved answers. The candidate does not need to retake the test.</p>
            <button
              type="button"
              className="paper-button"
              disabled={retrying}
              onClick={onRetry}
            >
              <RefreshCw size={14} className={retrying ? "animate-spin" : ""} />
              {retrying ? "Retrying…" : "Try again"}
            </button>
            {retryError && (
              <p className="mt-2 text-sm text-red-700" role="alert">
                {retryError}
              </p>
            )}
          </div>
        )}
      </section>
    );
  }

  if (variant === "hr") {
    const codingSection = scorecard.sections.find((section) => section.type === "coding");
    const codingResults = codingSection?.questionResults ?? [];

    return (
      <div className="hr-screening-scorecard">
        <header className="hr-scorecard-header">
          <div>
            <p className="hr-scorecard-kicker">Candidate screening scorecard</p>
            <h2>{candidateName || "Assessment results"}</h2>
            <p className="hr-scorecard-subtitle">
              {[jobTitle, "Screening stage"].filter(Boolean).join(" · ")}
            </p>
          </div>
        </header>

        <div className="hr-scorecard-summary">
          <section className="hr-scorecard-overall" aria-label="Overall screening score">
            <span className="hr-scorecard-kicker">Overall</span>
            <strong>{scorecard.overallPercentage}%</strong>
            <small>Average of {scorecard.sections.length} sections</small>
          </section>
          <div className="hr-scorecard-bars">
            {scorecard.sections.map((section) => (
              <div className="hr-scorecard-bar-row" key={section.type}>
                <div>
                  <b>{section.name}</b>
                  <strong>{section.percentage}%</strong>
                </div>
                <div
                  className="hr-scorecard-track"
                  role="progressbar"
                  aria-label={`${section.name} score`}
                  aria-valuenow={section.percentage}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <span style={{ width: `${section.percentage}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="hr-scorecard-metrics">
          {scorecard.sections.map((section) => {
            const solved = section.type === "coding"
              ? section.questionResults.filter((result) => {
                  if (result.score === 100) return true;
                  const passedCases = passedTestCases(result.feedback);
                  return Boolean(passedCases && Number(passedCases[1]) === Number(passedCases[2]));
                }).length
              : null;

            return (
              <article
                className={`hr-scorecard-metric${section.type === "coding" ? " is-coding" : ""}`}
                key={section.type}
              >
                <span>{section.name}</span>
                <p>
                  <strong>{section.type === "coding" ? solved : section.correct ?? 0}</strong>
                  {" of "}
                  {section.total} {section.type === "coding" ? "problems solved" : "correct"}
                </p>
              </article>
            );
          })}
        </div>

        {codingSection && codingResults.length > 0 && (
          <section className="hr-scorecard-coding">
            <h3>Coding problems</h3>
            <ul>
              {codingResults.map((result) => {
                const passedCases = passedTestCases(result.feedback);
                const percentage = passedCases
                  ? result.score ?? Math.round((Number(passedCases[1]) / Number(passedCases[2])) * 100)
                  : result.score;
                const resultSummary = passedCases
                  ? `${passedCases[1]} of ${passedCases[2]} test cases · ${percentage}%`
                  : `${result.feedback || "No test-case summary"}${percentage !== undefined ? ` · ${percentage}%` : ""}`;

                return (
                  <li key={result.questionId}>
                    <b>{result.title || result.questionId}</b>
                    <span>{resultSummary}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {analysis && (
          <section className="hr-scorecard-analysis">
            <h3>AI answer analysis</h3>
            <div className="hr-scorecard-analysis-body">
              <p>{analysis.summary}</p>
              <p className="hr-scorecard-disclaimer">
                Decision support only; this analysis does not make a hiring decision.
              </p>
              <div className="hr-scorecard-evidence">
                <div>
                  <h4>Strengths</h4>
                  <ul>{analysis.strengths.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>
                </div>
                <div>
                  <h4>Areas to improve</h4>
                  <ul>{analysis.areas_to_improve.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>
                </div>
              </div>
            </div>
          </section>
        )}

        <section className="hr-scorecard-flags">
          <h3>
            Potential malpractice flags
            <span>{proctorSignals.length}</span>
          </h3>
          <p>
            Automated camera, audio, tab, and fullscreen signals are unverified review evidence,
            not findings of misconduct or automatic outcomes.
          </p>
          {proctorSignals.length === 0 ? (
            <p className="hr-scorecard-no-flags">No proctoring flags were recorded.</p>
          ) : (
            <ul>
              {proctorSignals.map((signal, index) => (
                <li key={`${signal.occurredAt}-${index}`}>
                  <b>{signalLabels[signal.type] || signal.message}</b>
                  <span>{signal.message && signalLabels[signal.type] && ` · ${signal.message}`}</span>
                  <time>{new Date(signal.occurredAt).toLocaleString()}</time>
                </li>
              ))}
            </ul>
          )}
          {completedAt && <small>Completed {new Date(completedAt).toLocaleString()}</small>}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-slate-500">
            Screening scorecard
          </p>
          <h2 className="mt-1 text-xl font-bold text-slate-900">
            {candidateName || "Assessment results"}
          </h2>
          {jobTitle && <p className="text-sm text-slate-600">{jobTitle}</p>}
        </div>
        <div className="rounded-xl bg-indigo-50 px-4 py-3 text-right">
          <span className="block text-xs font-semibold uppercase text-indigo-700">
            Overall
          </span>
          <strong className="text-2xl text-indigo-950">
            {scorecard.overallPercentage}%
          </strong>
        </div>
      </header>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {scorecard.sections.map((section) => (
          <article
            className="rounded-xl border border-slate-200 bg-white p-4"
            key={section.type}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold text-slate-800">{section.name}</h3>
              <b className="text-lg text-slate-950">{section.percentage}%</b>
            </div>
            <div
              className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100"
              role="progressbar"
              aria-label={`${section.name} score`}
              aria-valuenow={section.percentage}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <motion.div
                className="h-full rounded-full bg-indigo-600"
                initial={{ width: 0 }}
                animate={{ width: `${section.percentage}%` }}
                transition={{ duration: 0.8, ease: "easeOut" }}
              />
            </div>
            <p className="mt-2 text-xs text-slate-500">
              {section.type === "coding"
                ? `${section.total} coding problems`
                : `${section.correct ?? 0} of ${section.total} correct`}
            </p>
            {section.questionResults.some((result) => result.feedback) && (
              <ul className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                {section.questionResults.map((result) =>
                  result.feedback ? (
                    <li className="text-xs leading-relaxed text-slate-600" key={result.questionId}>
                      <b>{result.title || result.questionId} · {result.score}%</b>
                      <span className="block">{result.feedback}</span>
                    </li>
                  ) : null,
                )}
              </ul>
            )}
          </article>
        ))}
      </div>

      {analysis && (
        <section className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-4">
          <h3 className="font-bold text-slate-900">AI answer analysis</h3>
          <p className="mt-2 text-sm leading-relaxed text-slate-700">{analysis.summary}</p>
          <p className="mt-3 text-xs font-medium text-slate-500">
            Decision support only. This analysis does not make a hiring decision.
          </p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <h4 className="text-sm font-semibold text-slate-800">Evidence-based strengths</h4>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-600">
                {analysis.strengths.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}
              </ul>
            </div>
            <div>
              <h4 className="text-sm font-semibold text-slate-800">Areas to improve</h4>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-600">
                {analysis.areas_to_improve.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}
              </ul>
            </div>
          </div>
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center gap-2">
          {proctorSignals.length ? (
            <AlertTriangle size={17} className="text-amber-600" />
          ) : (
            <CheckCircle2 size={17} className="text-emerald-600" />
          )}
          <h3 className="font-semibold text-slate-900">
            Potential malpractice flags ({proctorSignals.length})
          </h3>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          These automated camera, audio, tab, and fullscreen signals are unverified review evidence, not findings of misconduct or automatic outcomes.
        </p>
        {proctorSignals.length === 0 && (
          <p className="mt-3 text-sm text-slate-600">No proctoring flags were recorded.</p>
        )}
        {proctorSignals.length > 0 && (
          <ul className="mt-3 space-y-2">
            {proctorSignals.map((signal, index) => (
              <li
                className="flex flex-wrap justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm"
                key={`${signal.occurredAt}-${index}`}
              >
                <span className="font-medium text-slate-700">
                  {signalLabels[signal.type] || signal.message}
                  {signal.message && signalLabels[signal.type] && ` · ${signal.message}`}
                </span>
                <time className="text-xs text-slate-500">
                  {new Date(signal.occurredAt).toLocaleString()}
                </time>
              </li>
            ))}
          </ul>
        )}
        {completedAt && (
          <p className="mt-3 text-xs text-slate-500">
            Completed {new Date(completedAt).toLocaleString()}
          </p>
        )}
      </section>
    </div>
  );
}
