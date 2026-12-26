import { useEffect, useLayoutEffect, useRef, useState } from "react";
import axios from "axios";
import { gsap } from "gsap";
import { Archive, ArrowRight, CalendarDays, Plus, RefreshCw } from "lucide-react";
import DeskPager from "@/components/common/DeskPager";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useCompactDesk, useDeskPage } from "@/hooks/use-desk-page";
import {
  competencies,
  shortName,
  useRecruiterDecisions,
  type Scorecard,
} from "@/hooks/use-recruiter-decisions";
import type { JobPosting } from "@/types/recruitment";
import { stages, type Dossier, type Stage } from "@/data/hiringDesk";
import { panel, panelPortraits, type LoopData } from "@/data/interviewLoops";
import CandidatePortrait from "@/components/common/CandidatePortrait";
import { Portrait } from "./Dossier";
import {
  fetchFailedScreeningIds,
  fetchScreeningScorecard,
  retryScreeningScorecard,
  type ScreeningScorecardResponse,
} from "@/lib/api";
import ScreeningScorecard from "@/components/screening/ScreeningScorecard";

const mean = (values: number[]) =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
const dot = (n: number) =>
  "vote-dot " + (n >= 4 ? "yes" : n >= 3 ? "lean" : n ? "no" : "pending");
export default function ReviewDesk({
  people, jobs,
  onMove,
  onOpen,
  preview,
  plans,
  onLoop,
}: {
  people: Dossier[];
  jobs: JobPosting[];
  onMove: (person: Dossier, stage: Stage) => void;
  onOpen: (p: Dossier) => void;
  preview: boolean;
  plans: LoopData;
  onLoop: (p: Dossier) => void;
}) {
  const queue = people.filter((p) =>
    ["Onsite", "Interview", "Screen", "Offer"].includes(p.stage),
  );
  const [selected, setSelected] = useState("");
  const person = queue.find((p) => p.id === selected) ?? queue[0];
  const compact = useCompactDesk(),
    pages = useDeskPage(queue, compact ? 5 : 10);
  const records = useRecruiterDecisions(preview);
  const [editing, setEditing] = useState(false),
    [saving, setSaving] = useState(false);
  const [screeningScorecardOpen, setScreeningScorecardOpen] = useState(false);
  const [screeningScorecard, setScreeningScorecard] =
    useState<ScreeningScorecardResponse | null>(null);
  const [screeningScorecardLoading, setScreeningScorecardLoading] = useState(false);
  const [screeningScorecardError, setScreeningScorecardError] = useState("");
  const [screeningRetrying, setScreeningRetrying] = useState(false);
  const [screeningRetryError, setScreeningRetryError] = useState("");
  const screeningScorecardDialogRef = useRef<HTMLDivElement>(null);
  const screeningScorecardCloseTween = useRef<gsap.core.Tween | null>(null);
  const screeningScorecardClosing = useRef(false);
  const cards = records.items.filter(
    (d): d is Scorecard =>
      d.kind === "scorecard" && d.candidateId === person?.id,
  );
  const screeningCandidateId = person?.id;
  const [failedIds, setFailedIds] = useState<Set<string>>(new Set());
  const scorecardRequest = useRef(0);

  useEffect(() => {
    if (preview || screeningScorecardOpen) return;
    let active = true;
    async function refreshFailures() {
      try {
        const ids = await fetchFailedScreeningIds();
        if (active) setFailedIds(new Set(ids));
      } catch {
        // The individual scorecard still provides a retry action.
      }
    }
    void refreshFailures();
    window.addEventListener("focus", refreshFailures);
    return () => {
      active = false;
      window.removeEventListener("focus", refreshFailures);
    };
  }, [preview, screeningScorecardOpen]);

  useEffect(() => {
    if (
      !screeningScorecardOpen ||
      !screeningCandidateId ||
      screeningScorecard?.status !== "evaluating"
    ) {
      return;
    }

    let active = true;
    let timer: number;
    async function pollScorecard() {
      try {
        const result = await fetchScreeningScorecard(screeningCandidateId);
        if (!active) return;
        setScreeningScorecard(result);
        if (result.status === "evaluating") {
          timer = window.setTimeout(pollScorecard, 2500);
        }
      } catch {
        if (active) timer = window.setTimeout(pollScorecard, 5000);
      }
    }
    timer = window.setTimeout(pollScorecard, 2500);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [screeningCandidateId, screeningScorecard?.status, screeningScorecardOpen]);

  const planned =
    plans.items.find((l) => l.candidateId === person?.id)?.sessions ?? [];
  const team = jobs.find(j=>j.id===person?.jobId)?.assignments ?? [];
  const reviewers: { key?:string; name:string; stage?:string; card?:Scorecard; row?:number }[] = [
    ...team.map(r=>({key:r.email+r.type, name:r.name, stage:r.type, card:cards.find(c=>c.author===r.email && c.type===r.type)})),
    ...cards.filter(c=>!team.some(r=>r.email===c.author && r.type===c.type))
      .map(card=>({key:card.author+card.type, name:card.name || shortName(card.author), stage:card.type, card})),
    ...(preview ? Array.from(new Set(planned.map(s=>s.row))).map(row=>({name:panel[row][0],row})) : []),
  ];
  if (!reviewers.length) reviewers.push({ name: "Recruiter", card: undefined });
  const reviewersPage = useDeskPage(reviewers, compact ? 3 : 5);
  const votes = cards.filter((c) => mean(c.ratings) >= 3.5).length;
  useLayoutEffect(() => {
    const dialog = screeningScorecardDialogRef.current;
    if (!screeningScorecardOpen || !dialog) return;

    screeningScorecardClosing.current = false;
    screeningScorecardCloseTween.current?.kill();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      gsap.set(dialog, { clearProps: "opacity,visibility,transform" });
      return;
    }

    const entrance = gsap.fromTo(
      dialog,
      { autoAlpha: 0, scale: 0.96, y: 16 },
      {
        autoAlpha: 1,
        scale: 1,
        y: 0,
        duration: 0.32,
        ease: "power3.out",
        clearProps: "opacity,visibility,transform",
      },
    );
    return () => {
      entrance.kill();
      gsap.set(dialog, { clearProps: "opacity,visibility,transform" });
    };
  }, [screeningScorecardOpen]);

  function onScreeningScorecardOpenChange(open: boolean) {
    if (open) {
      setScreeningScorecardOpen(true);
      return;
    }
    if (screeningScorecardClosing.current) return;

    const dialog = screeningScorecardDialogRef.current;
    if (!dialog || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setScreeningScorecardOpen(false);
      return;
    }

    screeningScorecardClosing.current = true;
    screeningScorecardCloseTween.current = gsap.to(dialog, {
      autoAlpha: 0,
      scale: 0.97,
      y: 10,
      duration: 0.2,
      ease: "power2.in",
      onComplete: () => {
        screeningScorecardClosing.current = false;
        screeningScorecardCloseTween.current = null;
        setScreeningScorecardOpen(false);
      },
    });
  }

  async function showScreeningScorecard(retry = false) {
    if (!person || (retry && screeningRetrying)) return;
    const request = ++scorecardRequest.current;
    const retryInDialog = retry && screeningScorecardOpen;
    setScreeningScorecardOpen(true);
    setScreeningScorecardLoading(!retryInDialog);
    setScreeningRetrying(retry);
    setScreeningScorecardError("");
    setScreeningRetryError("");
    if (!retryInDialog) setScreeningScorecard(null);
    try {
      let result: ScreeningScorecardResponse;
      if (retry) {
        try {
          result = await retryScreeningScorecard(person.id);
        } catch (error) {
          // Another reviewer may already have restarted or finished the evaluation.
          if (!axios.isAxiosError(error) || error.response?.status !== 409) throw error;
          result = await fetchScreeningScorecard(person.id);
        }
      } else {
        result = await fetchScreeningScorecard(person.id);
      }
      if (request === scorecardRequest.current) setScreeningScorecard(result);
    } catch (error) {
      if (request !== scorecardRequest.current) return;
      const detail = axios.isAxiosError<{ detail?: string }>(error)
        ? error.response?.data?.detail ?? error.message
        : "Could not load the screening results.";
      if (retryInDialog) setScreeningRetryError(detail);
      else setScreeningScorecardError(detail);
    } finally {
      if (request === scorecardRequest.current) {
        setScreeningScorecardLoading(false);
        setScreeningRetrying(false);
      }
    }
  }
  return (
    <div className="review-desk reference-review">
      <section className="desk-panel person-index">
        <h2>
          Waiting for a decision <small>{queue.length}</small>
        </h2>
        {compact ? (
          <select
            className="compact-select"
            aria-label="Candidate to review"
            value={person?.id ?? ""}
            onChange={(e) => setSelected(e.target.value)}
          >
            {queue.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.role}{failedIds.has(p.id) ? " - Results unavailable" : ""}
              </option>
            ))}
          </select>
        ) : (
          <>
            <div className="index-list">
              {pages.rows.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setSelected(p.id)}
                  aria-pressed={p.id === person?.id}
                >
                  <Portrait person={p} />
                  <span>
                    <b>{p.name}</b>
                    <small>
                      {failedIds.has(p.id) ? "Results unavailable · " : ""}{p.role}, {p.stage}
                    </small>
                  </span>
                  <i className="queue-dots" aria-hidden="true">
                    {[0, 1, 2, 3].map((i) => (
                      <i
                        className={dot(
                          records.items.filter(
                            (d): d is Scorecard =>
                              d.kind === "scorecard" && d.candidateId === p.id,
                          )[i]?.ratings[0] ?? 0,
                        )}
                        key={i}
                      />
                    ))}
                  </i>
                </button>
              ))}
            </div>
            <DeskPager {...pages} label="review queue" />
          </>
        )}
        {!person && <p className="desk-empty">No candidates to review.</p>}
      </section>
      {person && (
        <>
          <article className="desk-panel review-paper" key={person.id}>
            <header className="person-heading">
              <Portrait person={person} />
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <h2>{person.name}</h2>
                {failedIds.has(person.id) && (
                  <strong className="block text-xs text-[var(--red)]">Screening results unavailable</strong>
                )}
                <p>
                  {[person.role, person.experience, person.city]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <div className="ml-auto flex max-w-[42%] shrink-0 flex-col items-end gap-1 text-right">
                {failedIds.has(person.id) && (
                  <button
                    type="button"
                    className="ink-button"
                    disabled={screeningRetrying}
                    aria-label={`Try again for ${person.name}’s screening results`}
                    onClick={() => void showScreeningScorecard(true)}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    Try again
                  </button>
                )}
                {preview && import.meta.env.MODE === "recording" ? (
                  <button type="button" className="paper-button" onClick={() => onOpen(person)}>
                    View profile
                  </button>
                ) : (
                  <button
                    type="button"
                    className={failedIds.has(person.id) ? "text-xs underline" : "paper-button"}
                    onClick={() => void showScreeningScorecard()}
                  >
                    Show screening scorecard
                  </button>
                )}
              </div>
            </header>
            <div className="file-ribbon">
              <span>{person.role}</span>
              <span>{person.source}</span>
              <div className="file-steps">
                {stages.map((s, i) => (
                  <small
                    className={
                      i <=
                      stages.indexOf(person.stage as (typeof stages)[number])
                        ? "reached"
                        : ""
                    }
                    key={s}
                  >
                    {s}
                  </small>
                ))}
              </div>
            </div>
            <div className="section-tools">
              <h3>Scorecards</h3>
              <button disabled={records.error} onClick={() => setEditing(true)}>
                <Plus size={13} /> Add your scorecard
              </button>
            </div>
            {records.error && (
              <button className="back-link" onClick={records.reload}>
                Reload scorecards
              </button>
            )}
            <div className="matrix-wrap">
              <table className="panel-matrix">
                <thead>
                  <tr>
                    <th aria-label="Competency" />
                    {reviewersPage.rows.map((r) => (
                      <th key={r.key ?? r.name}>
                        <CandidatePortrait
                          name={r.name}
                          gender={
                            r.row === undefined ? null : panelPortraits[r.row]
                          }
                        />
                        <b>{r.name}</b>
                        <small>
                          {[r.stage, r.card ? "Submitted" : "Awaiting review"].filter(Boolean).join(" · ")}
                        </small>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {competencies.map((c, i) => (
                    <tr key={c}>
                      <th scope="row">{c}</th>
                      {reviewersPage.rows.map((r) => (
                        <td key={r.key ?? r.name}>
                          <i
                            className={dot(r.card?.ratings[i] ?? 0)}
                            title={
                              r.card
                                ? r.card.ratings[i] + " of 5"
                                : "Awaiting review"
                            }
                            aria-label={
                              r.card
                                ? r.card.ratings[i] + " of 5"
                                : "Awaiting review"
                            }
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th>Overall</th>
                    {reviewersPage.rows.map((r) => (
                      <td key={r.key ?? r.name}>
                        <i className={dot(r.card ? mean(r.card.ratings) : 0)} />
                        <small>
                          {r.card
                            ? mean(r.card.ratings).toFixed(1) + "/5"
                            : "Pending"}
                        </small>
                      </td>
                    ))}
                  </tr>
                </tfoot>
              </table>
              <DeskPager {...reviewersPage} label="reviewers" />
            </div>
            <div className="section-tools">
              <h3>Notes</h3>
              <button onClick={() => onOpen(person)}>Open dossier</button>
            </div>
            <div className="file-notes">
              {cards
                .filter((c) => c.note)
                .map((c) => (
                  <p key={c.author}>
                    <b>{shortName(c.author)}</b> {c.note}
                  </p>
                ))}
              <p>
                <b>Application</b> {person.summary || "No summary on file."}
              </p>
            </div>
          </article>
          <aside className="desk-panel decision-panel recommendation">
            <span>Recommend hiring</span>
            <div>
              <strong className="display-number">{votes}</strong> of{" "}
              {cards.length}
            </div>
            <span className="review-chip">
              {cards.length
                ? votes > cards.length / 2
                  ? "Lean hire"
                  : "In review"
                : "Awaiting scorecards"}
            </span>
            <div className="vote-rail">
              {reviewersPage.rows.map((r) => (
                <i
                  key={r.key ?? r.name}
                  className={dot(r.card ? mean(r.card.ratings) : 0)}
                />
              ))}
            </div>
            <div className="rating-lines">
              {competencies.map((c, i) => {
                const score = mean(cards.map((d) => d.ratings[i]));
                return (
                  <div key={c}>
                    <span>{c}</span>
                    <meter min="0" max="5" value={score} />
                    <b>{cards.length ? score.toFixed(1) : "—"}</b>
                  </div>
                );
              })}
            </div>
            <div className="assigned-panel">
              <h3>The panel</h3>
              {reviewersPage.rows.map((r) => (
                <p key={r.key ?? r.name}>
                  <i>{r.name[0].toUpperCase()}</i>
                  {r.name}
                  <small>{[r.stage,r.card ? "Submitted" : "Pending"].filter(Boolean).join(" · ")}</small>
                </p>
              ))}
            </div>
            <div className="panel-actions">
              <button
                className="ink-button"
                onClick={() =>
                  onMove(person, person.stage === "Offer" ? "Hired" : "Offer")
                }
              >
                {person.stage === "Offer" ? "Mark as hired" : "Move to offer"}{" "}
                <ArrowRight size={14} />
              </button>
              {planned.length > 0 && (
                <button className="paper-button" onClick={() => onLoop(person)}>
                  <CalendarDays size={14} /> Onsite loop
                </button>
              )}
              <button
                className="danger-link"
                onClick={() => onMove(person, "Archived")}
              >
                <Archive size={13} /> Archive
              </button>
            </div>
          </aside>
          <Dialog open={editing} onOpenChange={setEditing}>
            <DialogContent className="file-dialog">
              <DialogTitle>Your scorecard</DialogTitle>
              <DialogDescription>
                {person.name} · {person.role}
              </DialogDescription>
              <form
                className="desk-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (saving) return;
                  const data = new FormData(e.currentTarget);
                  setSaving(true);
                  const ok = await records.save({
                    candidateId: person.id,
                    kind: "scorecard",
                    author: "Recruiter",
                    updated: new Date().toISOString(),
                    ratings: competencies.map((c) => Number(data.get(c))),
                    note: String(data.get("note") ?? "").trim(),
                  });
                  setSaving(false);
                  if (ok) setEditing(false);
                }}
              >
                {competencies.map((c) => (
                  <label className="field-label" key={c}>
                    {c}
                    <select required name={c} defaultValue="">
                      <option value="" disabled>
                        Choose rating
                      </option>
                      {[1, 2, 3, 4, 5].map((i) => (
                        <option key={i} value={i}>
                          {i} of 5
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                <label className="field-label">
                  Notes
                  <textarea name="note" maxLength={700} rows={2} />
                </label>
                <button className="ink-button" disabled={saving}>
                  Save scorecard
                </button>
              </form>
            </DialogContent>
          </Dialog>
          <Dialog
            open={screeningScorecardOpen}
            onOpenChange={onScreeningScorecardOpenChange}
          >
            <DialogContent
              ref={screeningScorecardDialogRef}
              className="file-dialog screening-scorecard-dialog"
            >
              <DialogTitle className="sr-only">Candidate screening scorecard</DialogTitle>
              <DialogDescription className="sr-only">
                {person.name} · {person.role}
              </DialogDescription>
              {screeningScorecardLoading ? (
                <p className="flex items-center justify-center gap-2 py-8 text-sm" role="status">
                  <RefreshCw className="motion-safe:animate-spin" size={16} aria-hidden="true" />
                  {screeningRetrying ? "Retrying screening evaluation…" : "Loading screening results…"}
                </p>
              ) : screeningScorecardError ? (
                <p className="rounded-lg bg-red-50 p-4 text-sm text-red-700" role="alert">
                  {screeningScorecardError}{" "}
                  <button type="button" className="underline" onClick={() => void showScreeningScorecard()}>
                    Reload scorecard
                  </button>
                </p>
              ) : screeningScorecard ? (
                <ScreeningScorecard
                  status={screeningScorecard.status}
                  scorecard={screeningScorecard.scorecard}
                  analysis={screeningScorecard.analysis}
                  evaluationError={screeningScorecard.evaluationError}
                  proctorSignals={screeningScorecard.proctorSignals}
                  candidateName={person.name}
                  jobTitle={screeningScorecard.jobTitle}
                  completedAt={screeningScorecard.completedAt}
                  variant="hr"
                  onRetry={() => void showScreeningScorecard(true)}
                  retrying={screeningRetrying}
                  retryError={screeningRetryError}
                />
              ) : null}
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
