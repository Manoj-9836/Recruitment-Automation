import { useEffect, useState, useRef, type ReactNode } from "react";
import {
  ArrowLeft,
  BarChart3,
  BriefcaseBusiness,
  Files,
  FileText,
  GraduationCap,
  Layers3,
  LogIn,
  MapPin,
  Plus,
  Trash2,
  UserRound,
} from "lucide-react";
import { toast } from "react-toastify";
import type { HireEmailStatus } from "@/lib/api";
import DeskShell, { DeskHeading } from "@/components/layout/DeskShell";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  pipelineRoster,
  stages,
  type DeskView,
  type Dossier,
  type PipelineList,
  type Stage,
} from "@/data/hiringDesk";
import type {
  CandidateGender,
  JobPosting,
  InterviewMeeting,
} from "@/types/recruitment";
import CandidatePortrait from "@/components/common/CandidatePortrait";
import { GenderField } from "@/components/auth/JobApplicationForm";
import DeskPager from "@/components/common/DeskPager";
import { useDeskPage } from "@/hooks/use-desk-page";
import PipelineBoard from "./PipelineBoard";
import { matchesSearch } from "@/data/hiringDesk";
import ReviewDesk from "./ReviewDesk";
import InterviewDesk from "./InterviewDesk";
import { occupied, clash, type PlanChange, type LoopData } from "@/data/interviewLoops";
import OffersDesk from "./OffersDesk";
import { Portrait } from "./Dossier";
import { useConfirmDialog } from "@/hooks/use-confirm-dialog";

export default function HiringWorkspace({
  people,
  jobs,
  meetings,
  plans, onPlan, planError=false,
  preview = false,
  onAccount,
  onMove,
  onAdd,
  jobsPage,
  meetingError = false,
  reloadMeetings,
  onDeleteCandidate,
  onDeleteArchived,
}: {
  people: Dossier[];
  jobs: JobPosting[];
  meetings: InterviewMeeting[];
  plans:LoopData;
  onPlan:PlanChange;
  planError?:boolean;
  preview?: boolean;
  onAccount: () => void;
  onMove: (id: string, stage: Stage) => Promise<HireEmailStatus | void>;
  onAdd?: (
    name: string,
    role: string,
    city: string,
    gender: CandidateGender,
  ) => void;
  jobsPage: (openApplicant: (id: string) => void) => ReactNode;
  meetingError?: boolean;
  reloadMeetings?: () => void;
  onDeleteCandidate?: (id: string) => Promise<void>;
  onDeleteArchived?: () => Promise<string[]>;
}) {
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [view, setView] = useState<DeskView>("Pipeline");
  const [query, setQuery] = useState("");
  const [detailPane,setDetailPane] = useState(false);
  const paneLabels = {Pipeline:["Stages","Review queue"], Debrief:["Scorecard","Decision"], Interviews:["Schedule","Candidates"], Offers:["Offers","Offer file"], Jobs:[]};
  const [focusId, setFocusId] = useState("");
  const [list, setList] = useState<{ title: PipelineList; role: string } | null>(
    null,
  );
  const [adding, setAdding] = useState(false);
  const [gender, setGender] = useState<CandidateGender | "">("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  useEffect(
    () => () => {
      toast.dismiss("candidate-move");
    },
    [],
  );
  const focus = people.find((p) => p.id === focusId);
  const openJobs = jobs.filter((j) => j.isActive !== false);
  const roles = [
    ...new Set([
      ...openJobs.map((j) => j.title),
      ...people.filter((p) => p.stage !== "Archived").map((p) => p.role),
    ]),
  ];
  const available = people.filter((p) => matchesSearch(p, query));
  const inProcess = people.filter(
    (p) => p.stage !== "Archived" && p.stage !== "Hired",
  );
  const reviewing = people.filter((p) =>
    ["Screen", "Interview", "Onsite"].includes(p.stage),
  );
  const listed = list ? pipelineRoster(people, list.role, query, preview).rows(list.title) : [];
  const files = useDeskPage(listed, 6);
  const offers = people.filter((p) => p.stage === "Offer");
  const planningIds = new Set(people.filter(p=>p.stage==="Interview" || p.stage==="Onsite").map(p=>p.id));
  const setupNeeded = plans.items.filter(loop=>!loop.booked && planningIds.has(loop.candidateId)
    && loop.sessions.some(slot=>loop.panel?.[slot.row]?.missingConnections?.length)).length;
  const cancelling = plans.items.filter(loop=>loop.pendingCancellations?.length).length;
  const conflicts = plans.items.reduce((total,loop)=>{
    if(loop.booked || loop.pendingCancellations?.length || !planningIds.has(loop.candidateId)) return total;
    const busy = occupied(loop,plans);
    return total + loop.sessions.filter((s,i)=>clash(s,i,loop.sessions,busy)).length;
  },0);
  const subtitles = {
    Pipeline: `${inProcess.length} ${inProcess.length===1?"person":"people"} in process across ${openJobs.length} open ${openJobs.length===1?"role":"roles"}.`,
    Debrief: `${reviewing.length} candidates waiting for a decision.`,
    Interviews: cancelling ? cancelling + (cancelling===1 ? " loop has" : " loops have") + " pending cancellations. Resolve them to release the reserved times."
      : plans.adminMissing?.length ? "Connect " + plans.adminMissing.join(" and ") + " in Settings to book interviews." : setupNeeded
      ? setupNeeded + (setupNeeded===1 ? " timeline needs" : " timelines need") + " interviewer setup before booking."
      : `${conflicts === 0 ? "No conflicts" : conflicts + (conflicts === 1 ? " conflict" : " conflicts") + " to fix"}. Check calendars before sending Zoom invitations.`,
    Offers: `${offers.length} open ${offers.length === 1 ? "offer" : "offers"} · ${people.filter((p) => p.stage === "Hired").length} accepted`,
    Jobs: "",
  };
  function navigate(next: DeskView) {
    setView(next);
    setDetailPane(false);
    setQuery("");
    setFocusId("");
    setList(null);
    window.scrollTo(0, 0);
  }
  async function move(p: Dossier, stage: Stage) {
    if (savingRef.current || p.stage === stage) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const hireEmail = await onMove(p.id, stage);
      const emailProblem = hireEmail === "invalid_address" || hireEmail === "failed";
      setFocusId("");
      setList(null);
      toast.dismiss("candidate-move");
      toast(
        ({ closeToast }) => (
          <span className="stage-notice">
            {p.name} moved to {stage}.
            {hireEmail === "sent" && " Congratulations email sent."}
            {hireEmail === "invalid_address" && " No email sent. Check the candidate’s email address."}
            {hireEmail === "failed" && " Couldn’t confirm the congratulations email. Check the mail logs before resending."}
            {!preview && stage === "Archived" && p.stage !== "Hired" && " Undo now to cancel the decision email."}
            <button
              onClick={async () => {
                closeToast();
                try {
                  await onMove(p.id, p.stage);
                } catch {
                  toast.error("Could not undo the move.");
                }
              }}
            >
              {hireEmail ? "Undo move" : "Undo"}
            </button>
          </span>
        ),
        {
          toastId: "candidate-move",
          type: emailProblem ? "warning" : "default",
          autoClose: emailProblem ? false : 5000,
          style: { width: "400px", maxWidth: "calc(100vw - 24px)" },
        },
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The stage could not be saved. Please try again.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }
  async function deleteArchivedApplication(id: string) {
    if (!onDeleteCandidate) return;
    const candidate = people.find((person) => person.id === id);
    const confirmed = await confirm({
      title: "Delete archived application?",
      description: `Permanently delete ${candidate?.name ?? "this candidate"}'s archived application? HireFlow will send a decision email if one hasn't already been queued or sent. This cannot be undone.`,
      confirmLabel: "Delete application",
      tone: "danger",
    });
    if (!confirmed) return;
    try {
      await onDeleteCandidate(id);
      setFocusId("");
      toast.success("Archived application deleted.");
    } catch {
      toast.error("Could not delete the archived application.");
    }
  }
  async function deleteAllArchivedApplications() {
    if (!onDeleteArchived || !list || list.title !== "Archived") return;
    const confirmed = await confirm({
      title: "Delete all archived applications?",
      description:
        "This permanently deletes every archived application and its interview and score records. HireFlow will send decision emails for applications that haven't been notified yet. This cannot be undone.",
      confirmLabel: "Delete all",
      tone: "danger",
    });
    if (!confirmed) return;
    try {
      const deletedIds = await onDeleteArchived();
      toast.success(
        deletedIds.length
          ? `${deletedIds.length} archived application${deletedIds.length === 1 ? "" : "s"} deleted.`
          : "There are no archived applications to delete.",
      );
    } catch {
      toast.error("Could not delete the archived applications.");
    }
  }
  const closeDossier = () => {
    setList(null);
    setFocusId("");
  };
  return (
    <>
    {confirmDialog}
    <DeskShell
      view={view}
      onView={navigate}
      preview={preview}
      account={onAccount}
      counts={{
        Pipeline: people.filter(
          (p) =>
            (p.days ?? 0) > 7 && p.stage !== "Archived" && p.stage !== "Hired",
        ).length,
        Debrief: reviewing.length,
        Interviews: conflicts,
        Offers: offers.length,
      }}
    >
      {view === "Jobs" ? (
        jobsPage(setFocusId)
      ) : (
        <>
          <DeskHeading
            title={view}
            subtitle={subtitles[view] + (preview ? " Sample data." : "")}
            search={query}
            onSearch={(value) => {
              setQuery(value);
              if (view === "Offers") setDetailPane(false);
            }}
            action={
              <>
                <button
                  className="ink-button add-candidate"
                  onClick={() => {
                    setGender("");
                    setAdding(true);
                  }}
                >
                  <Plus size={16} /> Add candidate
                </button>
                {preview && import.meta.env.MODE !== "recording" && (
                  <button
                    className="mobile-signin paper-button"
                    onClick={onAccount}
                  >
                    <LogIn size={15} /> Sign in
                  </button>
                )}
              </>
            }
          />
          <nav className="compact-pane-tabs" aria-label={view+" panels"}>{paneLabels[view].map((label,i)=><button key={label} aria-pressed={detailPane===Boolean(i)} onClick={()=>setDetailPane(Boolean(i))}>{label}</button>)}</nav>
          <div className="desk-view" key={view} data-pane={detailPane?"details":"main"}>
            {view === "Pipeline" && (
              <PipelineBoard
                people={people}
                roles={roles}
                search={query}
                preview={preview}
                onOpen={(p) => setFocusId(p.id)}
                onList={(title, role) => {
                  files.setPage(0);
                  setList({ title, role });
                }}
                onMove={move}
              />
            )}
            {view === "Debrief" && (
              <ReviewDesk jobs={jobs}
                preview={preview} plans={plans}
                onLoop={p=>{navigate("Interviews");setQuery(p.name);}}
                people={available}
                onOpen={(p) => setFocusId(p.id)}
                onMove={move}
              />
            )}
            {view === "Interviews" && (
              <InterviewDesk
                people={people} plans={plans} onPlan={onPlan} planError={planError}
                onSelectMeeting={()=>setDetailPane(false)}
                onCalendarSelect={()=>setDetailPane(true)}
                meetings={meetings}
                search={query}
                error={meetingError}
                onRetry={() => reloadMeetings?.()}
              />
            )}
            {view === "Offers" && (
              <OffersDesk
                preview={preview}
                moving={saving}
                onSelectOffer={() => setDetailPane(true)}
                people={people}
                jobs={jobs}
                query={query}
                onClearSearch={() => setQuery("")}
                onPipeline={() => navigate("Pipeline")}
                onOpen={(p) => setFocusId(p.id)}
                onMove={move}
              />
            )}
          </div>
        </>
      )}
      <Dialog
        open={Boolean(focus || list)}
        onOpenChange={(open) => {
          if (!open) closeDossier();
        }}
      >
        <DialogContent className={focus ? "file-dialog dossier-dialog" : "file-dialog"}>
          {focus ? (
            <>
              <div className="dossier-layout">
                <aside className="dossier-sidebar">
                  <Portrait person={focus} />
                  <h2 className="dossier-name">{focus.name}</h2>
                  <p className="dossier-role">{focus.role}</p>
                  <div className="dossier-sidebar-facts">
                    <div className="dossier-sidebar-fact">
                      <UserRound size={18} aria-hidden="true" />
                      <span>
                        <small>Source</small>
                        <strong>{focus.source}</strong>
                      </span>
                    </div>
                    {focus.city && (
                      <div className="dossier-sidebar-fact">
                        <MapPin size={18} aria-hidden="true" />
                        <span>
                          <small>Location</small>
                          <strong>{focus.city}</strong>
                        </span>
                      </div>
                    )}
                    <div className="dossier-sidebar-fact">
                      <BriefcaseBusiness size={18} aria-hidden="true" />
                      <span>
                        <small>Experience</small>
                        <strong>{focus.experience || "Unspecified"}</strong>
                      </span>
                    </div>
                    <div className="dossier-sidebar-fact">
                      <BarChart3 size={18} aria-hidden="true" />
                      <span>
                        <small>ATS match</small>
                        <strong>
                          {focus.status === "processing"
                            ? "Analyzing…"
                            : focus.status === "analysis_failed"
                              ? "Unavailable"
                              : focus.ats ?? "—"}
                          {focus.status !== "processing" &&
                            focus.status !== "analysis_failed" &&
                            focus.ats != null
                            ? " / 100"
                            : ""}
                        </strong>
                      </span>
                    </div>
                  </div>
                </aside>
                <main className="dossier-main">
                  {list && (
                    <button className="back-link" onClick={() => setFocusId("")}>
                      <ArrowLeft size={14} /> {list.title}
                    </button>
                  )}
                  <header className="dossier-header">
                    <FileText size={23} aria-hidden="true" />
                    <div>
                      <DialogTitle>Candidate Details</DialogTitle>
                      <DialogDescription>
                        Complete profile and skills overview
                      </DialogDescription>
                    </div>
                  </header>
                  {focus.summary && (
                    <p className="dossier-summary">{focus.summary}</p>
                  )}
                  {preview && focus.resumePreview && (
                    <a className="paper-button" href={focus.resumePreview} target="_blank" rel="noreferrer">View résumé</a>
                  )}
                  {focus.status === "processing" && (
                    <p className="analysis-status" role="status">
                      Résumé analysis is still running. This profile will update automatically.
                    </p>
                  )}
                  {focus.status === "analysis_failed" && (
                    <p className="analysis-status analysis-status-error" role="alert">
                      Résumé analysis could not be completed. Ask an administrator to review the worker logs.
                    </p>
                  )}
                  <section className="dossier-skills" aria-labelledby="dossier-skills-title">
                    <h3 id="dossier-skills-title"><Layers3 size={20} aria-hidden="true" /> Skills</h3>
                    <div className="skill-list">
                      {focus.skills.length ? (
                        focus.skills.map((s, i) => (
                          <span key={i}>{s}</span>
                        ))
                      ) : (
                        <span className="dossier-empty-value">No skills listed</span>
                      )}
                    </div>
                  </section>
                  <section className="dossier-education" aria-labelledby="dossier-education-title">
                    <h3 id="dossier-education-title"><GraduationCap size={20} aria-hidden="true" /> Education</h3>
                    {focus.education?.length ? (
                      <div className="dossier-education-list">
                        {focus.education.map((item, index) => (
                          <article className="education-record" key={`${item}-${index}`}>
                            <div className="education-record-copy">
                              <strong>{item}</strong>
                            </div>
                          </article>
                        ))}
                      </div>
                    ) : (
                      <p className="dossier-empty-value">No education details provided</p>
                    )}
                  </section>
                  <section className="dossier-pipeline" aria-labelledby="dossier-pipeline-title">
                    <h3 id="dossier-pipeline-title"><Layers3 size={20} aria-hidden="true" /> Pipeline Stage</h3>
                    <label className="field-label">
                      <span className="sr-only">Pipeline stage</span>
                      <select
                        value={focus.stage}
                        disabled={saving}
                        onChange={(e) => void move(focus, e.target.value as Stage)}
                      >
                        {[...stages, "Archived"].map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </select>
                    </label>
                  </section>
                  {focus.stage === "Archived" && onDeleteCandidate && (
                    <button
                      className="danger-link"
                      onClick={() => void deleteArchivedApplication(focus.id)}
                    >
                      <Trash2 size={14} /> Delete application
                    </button>
                  )}
                </main>
              </div>
            </>
          ) : (
            list && (
              <>
                <DialogTitle>{list.title}</DialogTitle>
                <DialogDescription>
                  {listed.length} candidate dossiers
                </DialogDescription>
                {list.title === "Archived" &&
                  onDeleteArchived &&
                  listed.length > 0 && (
                    <button
                      className="danger-link archive-delete-all"
                      onClick={() => void deleteAllArchivedApplications()}
                    >
                      <Trash2 size={14} /> Delete all archived applications
                    </button>
                  )}
                <div className="file-list">
                  {files.rows.map((p) =>
                    list.title === "Archived" && onDeleteCandidate ? (
                      <div className="archived-file-row" key={p.id}>
                        <button
                          className="archived-file-open"
                          onClick={() => setFocusId(p.id)}
                        >
                          <Portrait person={p} />
                          <span>
                            <b>{p.name}</b>
                            <small>{p.role}</small>
                          </span>
                          <span className="file-list-stage">{p.stage}</span>
                        </button>
                        <button
                          type="button"
                          className="archived-file-delete"
                          aria-label={`Delete ${p.name}'s archived application`}
                          title="Delete application"
                          onClick={() => void deleteArchivedApplication(p.id)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    ) : (
                      <button key={p.id} onClick={() => setFocusId(p.id)}>
                        <Portrait person={p} />
                        <span>
                          <b>{p.name}</b>
                          <small>{p.role}</small>
                        </span>
                        <span className="file-list-stage">{p.stage}</span>
                      </button>
                    ),
                  )}
                  {!listed.length && (
                    <p className="desk-empty">
                      <Files size={18} /> No dossiers here yet.
                    </p>
                  )}
                </div>
                <DeskPager {...files} label="dossiers" />
              </>
            )
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="file-dialog">
          <DialogTitle>Add candidate</DialogTitle>
          <DialogDescription>
            {preview
              ? "Create a sample dossier for this visit."
              : "Choose a role to open its application form."}
          </DialogDescription>
          {preview && onAdd ? (
            <form
              className="desk-form"
              onSubmit={(e) => {
                e.preventDefault();
                const values = new FormData(e.currentTarget);
                const name = String(values.get("name")).trim();
                if (!name || !gender) return;
                onAdd(
                  name,
                  String(values.get("role")),
                  String(values.get("city")).trim(),
                  gender,
                );
                setAdding(false);
                navigate("Pipeline");
              }}
            >
              <div className="quick-identity">
                <CandidatePortrait name="" gender={gender || null} />
                <GenderField value={gender} onChange={setGender} />
              </div>
              <label className="field-label">
                Full name
                <input required name="name" maxLength={100} />
              </label>
              <label className="field-label">
                Role
                <select name="role">
                  {roles.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
              <label className="field-label">
                City
                <input name="city" maxLength={80} />
              </label>
              <button className="ink-button" type="submit">
                Add to pipeline
              </button>
            </form>
          ) : (
            <div className="desk-form">
              {openJobs
                .filter((j) => j.applySlug)
                .map((j) => (
                  <a
                    key={j.id}
                    className="paper-button"
                    href={"?apply=" + encodeURIComponent(j.applySlug!)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {j.title}
                  </a>
                ))}
              {!openJobs.some((j) => j.applySlug) && (
                <>
                  <p>Create an open role to receive applications.</p>
                  <button
                    className="ink-button"
                    onClick={() => {
                      setAdding(false);
                      navigate("Jobs");
                    }}
                  >
                    Open jobs
                  </button>
                </>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </DeskShell>
    </>
  );
}
