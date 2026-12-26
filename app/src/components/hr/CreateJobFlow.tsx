import { QuestionProgress } from "./JobQuestions";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, ArrowRight, ArrowLeft, FileText, Check, UploadCloud, Plus, Trash2, BriefcaseBusiness, X } from "lucide-react";
import { DeskHeading } from "@/components/layout/DeskShell";
import { useConfirmDialog } from "@/hooks/use-confirm-dialog";
import { defaultOfferCurrency, formatSalaryBand } from "@/lib/offerSalary";
import type { AssessmentType, JobPosting } from "@/types/recruitment";

interface Props {
  onSave: (data: Partial<JobPosting>, pdf?: File) => Promise<void>;
  onUpdate?: (data: Partial<JobPosting>, pdf?: File) => Promise<void>;
  onCancel: () => void;
  initialSection?: "recruiters";
  editingJob?: JobPosting | null;
  cloneSource?: JobPosting;
}

function cloneDraft(source: JobPosting): Partial<JobPosting> {
  const today = new Intl.DateTimeFormat("sv-SE", {timeZone: "Asia/Kolkata"}).format(new Date());
  return {
    title: "Copy of " + source.title.slice(0, 247),
    department: source.department,
    location: source.location,
    workType: source.workType,
    experienceMin: source.experienceMin,
    experienceMax: source.experienceMax,
    salaryCurrency: source.salaryCurrency,
    salaryMin: source.salaryMin,
    salaryMax: source.salaryMax,
    applicationDeadline: source.applicationDeadline && source.applicationDeadline >= today
      ? source.applicationDeadline : null,
    requiredAts: source.requiredAts,
    assessmentPlan: source.assessmentPlan?.slice(),
    interviewRounds: source.interviewRounds,
    assignments: source.assignments?.map(r => ({...r})),
  };
}
const steps = ["Job details", "Job description", "Screening", "Recruiters", "Review"];
const guidance = [
  "Set the role, location and application window.",
  "Upload the PDF that will be used to screen applications.",
  "Choose which tests candidates take and in what order.",
  "Assign a recruiter to each interview stage. You can add more than one.",
  "Check the job details and hiring team before saving.",
];
const defaultAssessmentPlan: AssessmentType[] = ["aptitude", "verbal", "coding"];
const assessmentOptions: { type: AssessmentType; title: string; questions: number }[] = [
  { type: "aptitude", title: "Aptitude & reasoning", questions: 25 },
  { type: "verbal", title: "Verbal ability", questions: 25 },
  { type: "coding", title: "Problem-solving coding", questions: 3 },
];
export default function CreateJobFlow({
  onSave,
  onUpdate,
  onCancel,
  initialSection,
  editingJob,
  cloneSource,
}: Props) {
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [step, setStep] = useState(editingJob && initialSection === "recruiters" ? 3 : 0);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const savedFile = (editingJob ?? cloneSource)?.jdFileName;
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    if (step === 0 && cloneSource && titleInput.current) {
      titleInput.current.focus({preventScroll: true});
      titleInput.current.select();
    } else {
      heading.current?.focus({ preventScroll: true });
    }
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [step, cloneSource]);
  const [busy, setBusy] = useState(false);
  const [pdf, setPdf] = useState<File>();
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Partial<JobPosting>>(() =>
    cloneSource ? cloneDraft(cloneSource) : editingJob
      ? { ...editingJob }
      : {
          title: "",
          department: "Engineering",
          location: "",
          workType: "Full-time",
          requiredAts: 80,
          assessmentPlan: [...defaultAssessmentPlan],
        },
  );
  const change = (values: Partial<JobPosting>) =>
    setDraft((prev) => ({ ...prev, ...values }));
  const assessmentPlan = draft.assessmentPlan ?? defaultAssessmentPlan;
  const bandCurrency = draft.salaryCurrency || defaultOfferCurrency;
  const salaryBand = formatSalaryBand(draft);
  function chooseFile(file?: File) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf") || file.size === 0 || file.size > 8 * 1024 * 1024) {
      setError("Choose a non-empty PDF up to 8 MB.");
      return;
    }
    setPdf(file);
    setError("");
  }
  function toggleAssessment(type: AssessmentType, checked: boolean) {
    const next = checked
      ? [...assessmentPlan, type]
      : assessmentPlan.filter((item) => item !== type);
    change({ assessmentPlan: next });
  }
  function moveAssessment(index: number, direction: -1 | 1) {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= assessmentPlan.length) return;
    const next = [...assessmentPlan];
    [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
    change({ assessmentPlan: next });
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (!draft.title?.trim()) {
      setStep(0);
      setError("Enter a job title.");
      return;
    }
    if (cloneSource && draft.title.trim().toLowerCase() === cloneSource.title.trim().toLowerCase()) {
      setStep(0);
      setError("Give the new job a different title.");
      titleInput.current?.focus();
      return;
    }
    if (
      step === 0 &&
      draft.experienceMin != null &&
      draft.experienceMax != null &&
      draft.experienceMin > draft.experienceMax
    ) {
      setError("Maximum experience must be at least the minimum.");
      return;
    }
    if (step === 0 && (draft.salaryMin != null || draft.salaryMax != null) && !salaryBand) {
      setError(draft.salaryMin == null || draft.salaryMax == null
        ? "Enter both salaries or leave the salary band blank."
        : "Maximum salary must be at least the minimum salary.");
      return;
    }
    if (
      step === 1 &&
      ((!pdf && !editingJob && !savedFile) ||
        (pdf && !pdf.name.toLowerCase().endsWith(".pdf")))
    ) {
      setError("Choose a PDF job description.");
      return;
    }
    if (step === 2 && assessmentPlan.length === 0) {
      setError("Choose at least one screening test.");
      return;
    }
    const quickReview = step === 0 && cloneSource && (pdf || savedFile) && assessmentPlan.length > 0 &&
      (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "review-clone";
    if (step === 3 || quickReview) {
      const rows = draft.assignments ?? [];
      const keys = rows.map(r => r.email.trim().toLowerCase() + "|" + r.type);
      if (rows.some(r => !/\p{L}/u.test(r.name.trim()) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email.trim())) || new Set(keys).size !== keys.length) {
        setStep(3);
        setError("Enter a name and valid email for each recruiter. Each email and stage combination must be unique.");
        return;
      }
    }
    if (quickReview) {
      setStep(4);
      return;
    }
    if (step < 4) {
      setStep(step + 1);
      return;
    }
    if (editingJob?.isActive !== false && draft.isActive === false) {
      const shouldClose = await confirm({
        title: "Close this job?",
        description:
          "New applications will stop and candidates for this role will move to Archived. Their applications will not be deleted.",
        confirmLabel: "Close job",
        tone: "danger",
      });
      if (!shouldClose) return;
    }
    setBusy(true);
    try {
      await (editingJob && onUpdate ? onUpdate : onSave)({
        ...draft,
        salaryCurrency: draft.salaryMin == null && draft.salaryMax == null ? null : bandCurrency,
      }, pdf);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
    {confirmDialog}
    <form className="role-editor" onSubmit={submit}>
      <DeskHeading
        title={cloneSource ? "Clone job" : editingJob ? "Edit job" : "Create a job"}
        subtitle={cloneSource ? "From " + cloneSource.title : editingJob ? editingJob.title : "New role setup"}
        action={<button type="button" className="paper-button" disabled={busy} onClick={onCancel}>
          <ArrowLeft size={15}/> {cloneSource ? "Cancel clone" : editingJob ? "Cancel edit" : "All jobs"}
        </button>}
      />
      <div className="role-book">
        <aside>
          <div className="role-book-title"><BriefcaseBusiness size={19}/> Job setup</div>
          <nav aria-label="Job setup steps">
            {steps.map((name,i)=><button type="button" key={name} disabled={i>step || busy}
              aria-current={step===i ? "step" : undefined} data-done={i<step}
              aria-label={"Step " + (i+1) + ", " + name}
              onClick={()=>{setError("");setStep(i);}}>
              <span>{i<step ? <Check size={16}/> : i+1}</span><strong>{name}</strong>
            </button>)}
          </nav>
          <div className="role-draft">
            <small>{editingJob ? "Editing" : "New job"}</small>
            <b>{draft.title?.trim() || "Untitled role"}</b>
            <span>{[draft.department,draft.location].filter(Boolean).join(" · ")}</span>
          </div>
        </aside>
        <div className="role-page">
          <section key={step} className="role-step">
            <small>Step {step + 1} of {steps.length}</small>
            <h2 tabIndex={-1} ref={heading}>{steps[step]}</h2>
            <p className="role-guidance">{cloneSource && step === 0
              ? "Rename the job. Continue to adjust the copied settings or go straight to review."
              : cloneSource && step === 1 && savedFile
                ? "Keep the original job description or upload a new PDF for this role."
                : cloneSource && step === 4
                  ? "Publishing creates a new application link and fresh questions. Assigned recruiters will be notified. Applicants and interviews stay with the original job."
                  : guidance[step]}</p>
        {busy && <QuestionProgress label={editingJob ? "Saving changes and checking assessment questions…" : "Generating assessment questions for this job…"} />}
        {step === 0 && (
          <div className="form-grid">
            <label className="field-label">
              {cloneSource ? "New job title" : "Job title"}
              <input
                ref={titleInput}
                required
                maxLength={255}
                placeholder="e.g. Frontend Engineer"
                value={draft.title ?? ""}
                onChange={(e) => change({ title: e.target.value })}
              />
            </label>
            <label className="field-label">
              Department
              <input
                maxLength={128} placeholder="e.g. Engineering"
                value={draft.department || ""}
                onChange={(e) => change({ department: e.target.value })}
              />
            </label>
            <label className="field-label">
              Location
              <input
                maxLength={255} placeholder="City or remote"
                value={draft.location || ""}
                onChange={(e) => change({ location: e.target.value })}
              />
            </label>
            <label className="field-label">
              Employment type
              <select
                value={draft.workType || ""}
                onChange={(e) => change({ workType: e.target.value })}
              >
                {[
                  ...new Set([
                    draft.workType || "",
                    "Full-time",
                    "Part-time",
                    "Contract",
                    "Internship",
                  ]),
                ].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label className="field-label">
              Min. experience (years)
              <input
                type="number"
                min={0}
                value={draft.experienceMin ?? ""}
                onChange={(e) =>
                  change({
                    experienceMin:
                      e.target.value === "" ? null : Number(e.target.value),
                  })
                }
              />
            </label>
            <label className="field-label">
              Max. experience (years)
              <input
                type="number"
                min={draft.experienceMin ?? 0}
                value={draft.experienceMax ?? ""}
                onChange={(e) =>
                  change({
                    experienceMax:
                      e.target.value === "" ? null : Number(e.target.value),
                  })
                }
              />
            </label>
            <fieldset className="role-salary">
              <legend>Salary band ({bandCurrency} per year)</legend>
              <div className="role-salary-inputs">
                {(["salaryMin", "salaryMax"] as const).map((key) => (
                  <label key={key} className="field-label">
                    <span>{key === "salaryMin" ? "Min" : "Max"}</span>
                    <input
                      name={key}
                      aria-label={key === "salaryMin" ? "Minimum salary" : "Maximum salary"}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={2147483647}
                      step={1}
                      value={draft[key] ?? ""}
                      onChange={(e) => {
                        setError("");
                        change({ [key]: e.target.value === "" ? null : Number(e.target.value) });
                      }}
                    />
                  </label>
                ))}
              </div>
              {salaryBand && <output>{salaryBand}</output>}
            </fieldset>
            <label className="field-label">
              Application deadline
              <input
                type="date"
                value={draft.applicationDeadline || ""}
                onChange={(e) =>
                  change({ applicationDeadline: e.target.value })
                }
              />
            </label>
            {editingJob && (
              <label className="field-label">
                Job status
                <select
                  value={draft.isActive === false ? "closed" : "active"}
                  onChange={(e) =>
                    change({ isActive: e.target.value === "active" })
                  }
                >
                  <option value="active">Active</option>
                  <option value="closed">Closed</option>
                </select>
                <small>
                  Closing moves this role’s candidates to Archived. Reopening
                  the role does not unarchive them.
                </small>
              </label>
            )}
          </div>
        )}
        {step === 1 && (
          <div className="role-document">
            <label className="role-upload" data-drag={dragging}
              onDragOver={e=>{e.preventDefault();setDragging(true);}}
              onDragLeave={()=>setDragging(false)}
              onDrop={e=>{e.preventDefault();setDragging(false);chooseFile(e.dataTransfer.files[0]);}}>
              <UploadCloud size={34} strokeWidth={1.6}/>
              <strong>{pdf || savedFile ? "Choose a replacement PDF" : "Drop your job description here"}</strong>
              <span>PDF only · Up to 8 MB</span>
              <span className="paper-button">Browse files</span>
              <input type="file" aria-label="Job description PDF" accept=".pdf,application/pdf"
                onChange={e=>{chooseFile(e.target.files?.[0]);e.target.value="";}}/>
            </label>
            {(pdf || savedFile) && <div className="role-filename" role="status">
              <FileText size={19}/><span>{pdf?.name || savedFile}</span>
              {pdf ? <button className="jobs-icon" type="button" aria-label="Remove selected PDF" onClick={()=>setPdf(undefined)}><X size={16}/></button>
                : <small>Current PDF</small>}
            </div>}
          </div>
        )}
        {step === 2 && (
          <div className="role-screen">
            <label className="field-label">
              Minimum ATS match (%)
              <input
                required
                type="number"
                min={0}
                max={100}
                value={draft.requiredAts ?? ""}
                onChange={(e) =>
                  change({
                    requiredAts:
                      e.target.value === ""
                        ? undefined
                        : Number(e.target.value),
                  })
                }
              />
            </label>

            <fieldset className="role-tests">
              <legend>Screening test sequence</legend>
              <p className="text-sm text-slate-500">
                Candidates get the same questions in a different order. You can change coding questions in Job details until the first candidate starts.
              </p>
              {[...assessmentOptions].sort((a,b) => {
                const order = (type: AssessmentType) => assessmentPlan.includes(type) ? assessmentPlan.indexOf(type) : assessmentOptions.length;
                return order(a.type) - order(b.type);
              }).map((option) => {
                const index = assessmentPlan.indexOf(option.type);
                return (
                  <div
                    className="role-test" data-checked={index >= 0}
                    key={option.type}
                  >
                    <label>
                      <input
                        type="checkbox"
                        checked={index >= 0}
                        onChange={(event) =>
                          toggleAssessment(option.type, event.target.checked)
                        }
                      />
                      <span>
                        <b>{option.title}</b>
                        <small>
                          {option.type === "coding" ? "Up to " : ""}{option.questions} questions
                        </small>
                      </span>
                    </label>
                    {index >= 0 && (
                      <div>
                        <span>Step {index + 1}</span>
                        <button
                          type="button"
                          className="paper-button"
                          aria-label={`Move ${option.title} earlier`}
                          disabled={index === 0}
                          onClick={() => moveAssessment(index, -1)}
                        >
                          <ArrowUp size={14} />
                        </button>
                        <button
                          type="button"
                          className="paper-button"
                          aria-label={`Move ${option.title} later`}
                          disabled={index === assessmentPlan.length - 1}
                          onClick={() => moveAssessment(index, 1)}
                        >
                          <ArrowDown size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </fieldset>
          </div>
        )}
        {step === 3 && <div className="role-recruiters">
          {!draft.assignments?.length && <p>No recruiters assigned yet. You can also add them after publishing.</p>}
          {(draft.assignments ?? []).map((r,i)=><fieldset key={i} className="role-recruiter" aria-label={"Recruiter " + (i+1)}>
            {(["name","email","type"] as const).map(field=>{
              const update=(v:string)=>change({assignments:draft.assignments?.map((a,j)=>j===i?{...a,[field]:v}:a)});
              return <label key={field} className="field-label">{field==="type"?"Interview stage":field==="name"?"Recruiter name":"Recruiter email"}
                {field==="type"?<select value={r.type} onChange={e=>update(e.target.value)}><option value="HR">HR interview</option><option value="TR">Technical interview</option></select>:<input required maxLength={field==="name"?120:254} type={field==="email"?"email":"text"} value={r[field]} onChange={e=>update(e.target.value)}/>}
              </label>;
            })}
            <button type="button" aria-label={"Remove recruiter " + (i + 1)} className="jobs-icon jobs-trash" onClick={()=>change({assignments:draft.assignments?.filter((_,j)=>i!==j)})}><Trash2 size={16}/></button>
          </fieldset>)}
          <button type="button" className="paper-button" onClick={()=>change({assignments:[...(draft.assignments??[]),{name:"",email:"",type:"HR"}]})}><Plus size={16}/> Add recruiter</button>
        </div>}
        {step === 4 && editingJob && pdf && (
          <p className="mb-4 text-sm">Changing the job description generates a new question set, including coding selections, unless a candidate has already started.</p>
        )}
        {step === 4 && (
          <dl className="role-review">
            {[
              ["Role", draft.title],
              ["Status", draft.isActive === false ? "Closed" : "Active"],
              ["Recruiters", draft.assignments?.map(r=>r.name+" · "+r.type+" · "+r.email).join("; ") || "Unassigned"],
              ["Department", draft.department],
              ["Location", draft.location],
              ["Employment", draft.workType],
              ["Experience", draft.experienceMin != null || draft.experienceMax != null ? (draft.experienceMin ?? 0) + (draft.experienceMax != null ? "–" + draft.experienceMax : "+") + " years" : ""],
              ["Salary band", salaryBand],
              ["Deadline", draft.applicationDeadline],
              ["Description", pdf?.name || savedFile],
              ["ATS threshold", draft.requiredAts + "%"],
              [
                "Screening tests",
                assessmentPlan
                  .map((type, index) => {
                    const option = assessmentOptions.find((item) => item.type === type);
                    return `${index + 1}. ${option?.title ?? type} (${type === "coding" ? "up to " : ""}${option?.questions ?? 0})`;
                  })
                  .join("; "),
              ],
            ].map(([label, value]) => (
              <div key={label} className="role-fact">
                <dt>{label}</dt>
                <dd>{value || "Unspecified"}</dd>
              </div>
            ))}
          </dl>
        )}
        {error && (
          <p className="form-error mt-4" role="alert">
            {error}
          </p>
        )}
      </section>
      <footer>
        <button
          type="button"
          className="paper-button"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>
        <div>
          {step > 0 && (
            <button
              className="paper-button"
              type="button"
              disabled={busy}
              onClick={() => {
                setStep(step - 1);
                setError("");
              }}
            >
              <ArrowLeft size={14}/> Back
            </button>
          )}
          {cloneSource && step === 0 && (pdf || savedFile) && assessmentPlan.length > 0 && (
            <button type="submit" className="paper-button" value="review-clone" disabled={busy}>
              Review clone
            </button>
          )}
          <button className="ink-button" type="submit" disabled={busy}>
            {busy
              ? "Saving…"
              : step === 4
                ? editingJob
                  ? "Save changes"
                  : "Publish job"
                : "Continue"}
            {!busy && (step === 4 ? <Check size={15}/> : <ArrowRight size={15}/>)}
          </button>
        </div>
      </footer>
        </div>
      </div>
    </form>
    </>
  );
}
