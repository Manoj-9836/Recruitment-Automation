import { useEffect, useRef, useState, type FormEvent } from "react";
import { isAxiosError } from "axios";
import {
  ArrowLeft, ArrowRight, ArrowUpRight, BriefcaseBusiness, Building2, Check, CheckCheck,
  ChevronDown, CircleHelp, ClipboardCheck, CloudUpload, FileText, Globe, GraduationCap,
  Link2, Loader2, LockKeyhole, Mail, MapPin, Pencil, Phone, Plus, Trash2, UserRound, UsersRound, X,
  type LucideIcon,
} from "lucide-react";
import { DeskMark } from "@/components/layout/DeskShell";
import CandidatePortrait from "@/components/common/CandidatePortrait";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { sampleJobs } from "@/data/hiringDesk";
import { getPublicJob, submitJobApplication } from "@/lib/api";
import type { CandidateGender, JobPosting, PublicJobPosting } from "@/types/recruitment";
import "./job-application.css";

const steps = [
  { label: "Personal details", icon: UserRound, hint: "Tell us a little about yourself and how to reach you." },
  { label: "Experience", icon: BriefcaseBusiness, hint: "Share your background and any links to your work. All fields are optional." },
  { label: "Education", icon: GraduationCap, hint: "Add each qualification separately, or continue without one." },
  { label: "Résumé", icon: FileText, hint: "Attach a PDF with selectable text so we can read your résumé." },
  { label: "Review & submit", icon: ClipboardCheck, hint: "Check your details. You can edit any section before submitting." },
];
const reviewStep = steps.length - 1;
const genderLabels: Record<CandidateGender, string> = {
  male: "Male", female: "Female", other: "Other", undisclosed: "Prefer not to say",
};
const blankEducation = { degree: "", institution: "", year: "" };
type Education = typeof blankEducation;

const initialDetails = {
  fullName: "", email: "", phone: "", location: "", dob: "",
  company: "", experience: "", linkedin: "", portfolio: "", summary: "",
};
type Field = keyof typeof initialDetails;
type Issue = Field | keyof Education | "gender" | "resume";
type Errors = Partial<Record<Issue, string>>;

export function GenderField({ value, onChange, error, application = false }: {
  value: CandidateGender | "";
  onChange: (value: CandidateGender | "") => void;
  error?: string;
  application?: boolean;
}) {
  const select = (
    <select aria-label="Gender" name="gender" required value={value}
      aria-invalid={!!error} aria-describedby={error ? "ja-gender-error" : undefined}
      onChange={e => onChange(e.target.value as CandidateGender | "")}>
      <option value="">{application ? "Select gender" : "Select an option"}</option>
      {Object.entries(genderLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
    </select>
  );
  if (!application) return <label className="field-label">Gender{select}</label>;
  return (
    <label className="ja-field">
      <span>Gender<Required /></span>
      <span className="ja-input">
        <UsersRound />
        {select}
        <ChevronDown className="ja-chevron" />
      </span>
      <ErrorText name="gender" error={error} />
    </label>
  );
}

function Required() {
  return <span aria-hidden="true" className="ja-required"> *</span>;
}

function ErrorText({ name, error }: { name: Issue; error?: string }) {
  return error ? <small id={`ja-${name}-error`} className="ja-error">{error}</small> : null;
}

function ApplicationHelp() {
  return (
    <Dialog>
      <DialogTrigger className="ja-help"><CircleHelp size={18} />Need help?</DialogTrigger>
      <DialogContent className="ja-help-panel">
        <DialogTitle>Application help</DialogTitle>
        <DialogDescription>Keep this tab open while you apply. Your answers stay here until you submit or reload the page.</DialogDescription>
        <h3>What do I need?</h3>
        <p>Enter your full name and email, choose a gender option and attach your résumé. You can choose “Prefer not to say”.</p>
        <h3>What if my résumé won’t upload?</h3>
        <p>Export your document as a PDF with selectable text. Scanned images and password-protected files may be unreadable.</p>
        <h3>Can I change my answers?</h3>
        <p>Use Back or select a completed step. On the review screen, choose Edit beside the section you want to change.</p>
      </DialogContent>
    </Dialog>
  );
}

export default function JobApplicationForm({ applySlug, preview = false, previewJob }: { applySlug: string; preview?: boolean; previewJob?: JobPosting }) {
  const [job, setJob] = useState<PublicJobPosting | null>(null);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [step, setStep] = useState(0);
  const [furthest, setFurthest] = useState(0);
  const [details, setDetails] = useState(initialDetails);
  const [gender, setGender] = useState<CandidateGender | "">("");
  const [education, setEducation] = useState<Education[]>([]);
  const [entry, setEntry] = useState<Education>(blankEducation);
  const [editIndex, setEditIndex] = useState(-1);
  const [resume, setResume] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const visited = useRef(false);
  const editingReview = furthest === reviewStep && step < reviewStep;

  useEffect(() => {
    let current = true;
    const sample = preview && (previewJob ?? sampleJobs.find(j => j.id === applySlug));
    const request = preview
      ? Promise.resolve(sample ? { ...sample, applySlug: sample.id } : null)
      : getPublicJob(applySlug);
    request.then(j => { if (current) setJob(j); })
      .catch(() => { if (current) setJob(null); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [applySlug, preview, previewJob, retry]);

  useEffect(() => {
    const original = document.title;
    if (job) document.title = job.title + " · Apply with HireFlow";
    return () => { document.title = original; };
  }, [job]);

  useEffect(() => {
    if (!visited.current) return;
    heading.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [step, submitted]);

  function clearIssue(key: Issue) {
    if (errors[key]) setErrors(prev => ({ ...prev, [key]: undefined }));
  }

  function showErrors(issues: Errors) {
    setErrors(issues);
    const first = Object.keys(issues)[0];
    if (first) requestAnimationFrame(() => form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus());
    return !first;
  }

  function field(key: Field, label: string, placeholder: string, Icon?: LucideIcon, type = "text", autoComplete?: string) {
    const required = key === "fullName" || key === "email";
    return (
      <label className={"ja-field" + (required ? " ja-wide" : "")}>
        <span>{label}{required && <Required />}</span>
        <span className="ja-input">
          {Icon && <Icon />}
          <input type={type} name={key} required={required} autoComplete={autoComplete} placeholder={placeholder}
            max={type === "date" ? new Date().toLocaleDateString("sv-SE") : undefined}
            inputMode={key === "experience" ? "decimal" : undefined}
            aria-invalid={!!errors[key]} aria-describedby={errors[key] ? `ja-${key}-error` : undefined}
            value={details[key]} onChange={e => {
              setDetails({ ...details, [key]: e.target.value });
              clearIssue(key);
            }} />
        </span>
        <ErrorText name={key} error={errors[key]} />
      </label>
    );
  }

  function selectResume(file?: File) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf") || !file.size) {
      showErrors({ resume: "Choose a non-empty PDF file." });
      return;
    }
    clearIssue("resume");
    setResume(file);
  }

  function resetEntry() {
    setEntry(blankEducation);
    setEditIndex(-1);
    setErrors({});
  }

  function saveEducation() {
    const issues: Errors = {};
    if (!entry.degree.trim()) issues.degree = "Enter your degree or qualification.";
    if (!entry.institution.trim()) issues.institution = "Enter the institution name.";
    if (!/^\d{4}$/.test(entry.year)) issues.year = "Enter a four-digit year.";
    if (!showErrors(issues)) return false;
    const saved = { degree: entry.degree.trim(), institution: entry.institution.trim(), year: entry.year };
    setEducation(prev => editIndex < 0 ? [...prev, saved] : prev.map((v, i) => i === editIndex ? saved : v));
    resetEntry();
    return true;
  }

  function go(next: number) {
    if (submitting || next === step) return;
    if (next > step) {
      const issues: Errors = {};
      if (step === 0) {
        if (!details.fullName.trim()) issues.fullName = "Enter your full name.";
        if (!details.email.trim() || form.current?.querySelector<HTMLInputElement>('[name="email"]')?.validity.typeMismatch)
          issues.email = "Enter a valid email address.";
        if (!gender) issues.gender = "Select a gender or choose “Prefer not to say”.";
        const date = form.current?.querySelector<HTMLInputElement>('[name="dob"]');
        if (date && !date.validity.valid) issues.dob = "Use a valid date of birth in the past.";
      }
      if (step === 2 && (editIndex >= 0 || Object.values(entry).some(Boolean)) && !saveEducation()) return;
      if (step === 3 && !resume) issues.resume = "Attach your résumé as a PDF.";
      if (!showErrors(issues)) return;
    }
    visited.current = true;
    // An unfinished education edit must be revisited before returning to review.
    const pendingEducation = step === 2 && next < step && (editIndex >= 0 || Object.values(entry).some(Boolean));
    setFurthest(pendingEducation ? step : Math.max(furthest, next));
    setStep(next);
    setErrors({});
    setError("");
  }

  async function advance(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    if (step < reviewStep) {
      go(editingReview ? reviewStep : step + 1);
      return;
    }
    if (!job || !resume || !gender) return;
    setSubmitting(true);
    setError("");
    try {
      if (!preview) {
        await submitJobApplication(job.applySlug, {
          fullName: details.fullName.trim(), gender, dateOfBirth: details.dob,
          email: details.email.trim().toLowerCase(), phone: details.phone.trim(),
          location: details.location.trim(), currentCompany: details.company.trim(),
          totalExperience: details.experience.trim(), linkedinUrl: details.linkedin.trim(),
          portfolioUrl: details.portfolio.trim(), professionalSummary: details.summary.trim(),
          education: JSON.stringify(education.map(v => `${v.degree} - ${v.institution} (${v.year})`)),
          resume,
        });
      }
      setSubmitted(true);
    } catch (requestError) {
      const message = isAxiosError<{ detail?: unknown }>(requestError) ? requestError.response?.data?.detail : undefined;
      setError(typeof message === "string" ? message : "Your application could not be submitted. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const reviewRows = [
    [details.fullName, details.email, details.phone, details.location, gender && genderLabels[gender], details.dob && "Born " + details.dob],
    [details.company, details.experience && "Years of experience · " + details.experience, details.linkedin, details.portfolio],
    education.map(item => `${item.degree} · ${item.institution} (${item.year})`),
    [resume?.name, details.summary],
  ];
  const errorCount = Object.values(errors).filter(Boolean).length;
  const action = step === reviewStep
    ? preview ? "Finish preview" : "Submit application"
    : editingReview ? "Return to review" : "Continue";

  return (
    <main className="ja-page">
      <a href="#ja-form" className="ja-skip">Skip to application</a>
      <header className="ja-mast">
        <div>
          <span className="ja-brand"><DeskMark />HireFlow</span>
          <span className="ja-context">{preview ? "Application preview" : "Candidate application"}</span>
          <ApplicationHelp />
        </div>
      </header>
      <div className="ja-body">
        {loading || !job || submitted ? (
          <section className="ja-state" role="status" id="ja-form">
            {loading ? <Loader2 className="animate-spin" /> : !job ? <FileText /> : <CheckCheck />}
            <h1 tabIndex={-1} ref={heading}>
              {loading ? "Opening application…" : !job ? "Application unavailable"
                : preview ? "Preview complete" : "Application received"}
            </h1>
            {!loading && (!job ? (
              <>
                <p>Check your connection and try again. If the role has closed, contact the hiring team.</p>
                <button className="ja-next" onClick={() => { setLoading(true); setRetry(retry + 1); }}>Try again</button>
              </>
            ) : (
              <>
                <p>{preview ? "You completed the preview for " : "Thank you, " + details.fullName.trim() + ". We received your application for "}
                  <strong>{job.title}</strong>.{preview && " No application was sent."}</p>
                <a className="ja-next" href="/">Return to HireFlow <ArrowRight /></a>
              </>
            ))}
          </section>
        ) : (
          <div className="ja-sheet">
            <aside className="ja-role">
              <div className="ja-role-copy">
                <p className="ja-kicker">Applying for</p>
                <h1>{job.title}</h1>
                {(job.location || job.workType) && (
                  <div className="ja-meta">
                    {job.location && <span><MapPin />{job.location}</span>}
                    {job.workType && <span><BriefcaseBusiness />{job.workType}</span>}
                  </div>
                )}
                {job.jdFileUrl && /^(https?:\/\/|\/[^/])/i.test(job.jdFileUrl) && (
                  <a className="ja-jd" href={job.jdFileUrl} target="_blank" rel="noopener noreferrer">
                    View job description <ArrowUpRight size={15} />
                  </a>
                )}
              </div>
              <nav className="ja-steps" aria-label="Application steps">
                {steps.map(({ label, icon: Icon }, i) => (
                  <button key={label} type="button" aria-label={label}
                    aria-current={i === step ? "step" : undefined} data-done={i < step}
                    disabled={i > furthest || submitting} onClick={() => go(i)}>
                    <span>{i < step ? <Check /> : <Icon />}</span>
                    <b>{label}</b>
                  </button>
                ))}
              </nav>
              <div className="ja-scenery" aria-hidden="true" />
            </aside>

            <form className="ja-form" id="ja-form" noValidate ref={form} onSubmit={advance} aria-busy={submitting}>
              <div className="ja-progress">
                <span className="ja-kicker">Step {step + 1} of {steps.length}</span>
                <span aria-hidden="true">{steps.map(({ label }, i) => <i key={label} data-filled={i <= step} />)}</span>
              </div>
              <div className="ja-step" key={step}>
                <h2 tabIndex={-1} ref={heading}>{steps[step].label}</h2>
                <p className="ja-hint">{steps[step].hint}</p>
                {step === 0 && (
                  <div className="ja-grid">
                    {field("fullName", "Full name", "Enter your full name", UserRound, "text", "name")}
                    {field("email", "Email address", "you@example.com", Mail, "email", "email")}
                    {field("phone", "Phone number", "Enter phone number", Phone, "tel", "tel")}
                    {field("location", "Current location", "City, country", MapPin, "text", "address-level2")}
                    <GenderField application value={gender} error={errors.gender} onChange={value => {
                      setGender(value);
                      clearIssue("gender");
                    }} />
                    {field("dob", "Date of birth", "", undefined, "date", "bday")}
                  </div>
                )}
                {step === 1 && (
                  <div className="ja-grid ja-stack">
                    {field("company", "Current company or school", "Company or institution name", Building2, "text", "organization")}
                    {field("experience", "Years of experience", "For example, 2.5", BriefcaseBusiness)}
                    {field("linkedin", "LinkedIn profile", "linkedin.com/in/your-name", Link2, "url")}
                    {field("portfolio", "Portfolio website", "Link to your work", Globe, "url", "url")}
                  </div>
                )}
                {step === 2 && (
                  <>
                    <div className="ja-grid">
                      {(["degree", "institution", "year"] as const).map((key, i) => (
                        <label className={"ja-field" + (i < 2 ? " ja-wide" : "")} key={key}>
                          <span>{["Degree or qualification", "Institution", "Graduation year"][i]}</span>
                          <span className="ja-input">
                            {i === 0 ? <GraduationCap /> : i === 1 ? <Building2 /> : null}
                            <input name={key} inputMode={i === 2 ? "numeric" : "text"} maxLength={i === 2 ? 4 : undefined}
                              placeholder={["Degree or certification", "School or university", "YYYY"][i]}
                              aria-invalid={!!errors[key]} aria-describedby={errors[key] ? `ja-${key}-error` : undefined}
                              value={entry[key]} onChange={e => {
                                setEntry({ ...entry, [key]: e.target.value });
                                clearIssue(key);
                              }} />
                          </span>
                          <ErrorText name={key} error={errors[key]} />
                        </label>
                      ))}
                      <div className="ja-add">
                        <button type="button" className="ja-secondary" onClick={saveEducation}>
                          {editIndex < 0 ? <Plus /> : <Check />}{editIndex < 0 ? "Add entry" : "Save entry"}
                        </button>
                        {(editIndex >= 0 || Object.values(entry).some(Boolean)) && <button type="button" className="ja-link" onClick={resetEntry}>Cancel</button>}
                      </div>
                    </div>
                    <div className="ja-records" aria-live="polite">
                      {education.map((item, i) => (
                        <div key={i} className="ja-record">
                          <div><b>{item.degree}</b><p>{item.institution} · {item.year}</p></div>
                          <button type="button" aria-label={`Edit ${item.degree}`} disabled={editIndex !== -1 || Object.values(entry).some(Boolean)}
                            onClick={() => { setEntry(item); setEditIndex(i); form.current?.querySelector<HTMLInputElement>('[name="degree"]')?.focus(); }}>
                            <Pencil />
                          </button>
                          <button type="button" aria-label={`Delete ${item.degree}`} onClick={() => {
                            setEducation(education.filter((_, index) => i !== index));
                            if (editIndex === i) resetEntry();
                            if (editIndex > i) setEditIndex(editIndex - 1);
                          }}><Trash2 /></button>
                        </div>
                      ))}
                    </div>
                  </>
                )}
                {step === 3 && (
                  <div className="ja-grid ja-stack">
                    <div>
                      <label className="ja-drop" data-active={dragging}
                        onDragOver={e => { e.preventDefault(); setDragging(true); }}
                        onDragLeave={() => setDragging(false)}
                        onDrop={e => { e.preventDefault(); setDragging(false); selectResume(e.dataTransfer.files[0]); }}>
                        <input aria-label="Upload PDF résumé" type="file" name="resume" accept=".pdf,application/pdf"
                          aria-invalid={!!errors.resume} aria-describedby={errors.resume ? "ja-resume-error" : undefined}
                          onChange={e => { selectResume(e.target.files?.[0]); e.target.value = ""; }} />
                        {resume ? <FileText /> : <CloudUpload />}
                        <b>{resume ? resume.name : "Choose a PDF or drop it here"}</b>
                        <span>{resume ? `${Math.ceil(resume.size / 1024)} KB · Choose a different PDF` : "PDF résumé required"}</span>
                      </label>
                      <ErrorText name="resume" error={errors.resume} />
                      {resume && <button className="ja-link" type="button" onClick={() => {
                        setResume(null);
                        clearIssue("resume");
                        setFurthest(step);
                      }}><X /> Remove file</button>}
                    </div>
                    <label className="ja-field">
                      <span>Professional summary <small>(optional)</small></span>
                      <textarea rows={4} placeholder="What would you like the hiring team to know about you?"
                        value={details.summary} onChange={e => setDetails({ ...details, summary: e.target.value })} />
                    </label>
                  </div>
                )}
                {step === reviewStep && (
                  <div className="ja-review">
                    {reviewRows.map((values, i) => (
                      <div className="ja-review-row" key={steps[i].label}>
                        {i === 0 && <CandidatePortrait name={details.fullName} gender={gender || null} />}
                        <div>
                          <h3>{steps[i].label}</h3>
                          {values.some(Boolean) ? values.map((value, key) => value && <p key={key}>{value}</p>) : <p>Not provided</p>}
                        </div>
                        <button className="ja-link" type="button" disabled={submitting}
                          aria-label={`Edit ${steps[i].label}`} onClick={() => go(i)}><Pencil /> Edit</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {errorCount > 0 && <p className="sr-only" role="alert">{errorCount} {errorCount === 1 ? "field needs" : "fields need"} attention.</p>}
              {error && <p role="alert" className="ja-error">{error}</p>}
              <footer>
                {step === 0 ? <span className="ja-legend"><Required /> Required fields</span> :
                  <button className="ja-back" type="button" disabled={submitting} onClick={() => go(step - 1)}><ArrowLeft /> Back</button>}
                <button type="submit" className="ja-next" disabled={submitting}>
                  {submitting ? <><Loader2 className="animate-spin" />Submitting…</> : <>{action}<ArrowRight /></>}
                </button>
              </footer>
            </form>
          </div>
        )}
        {job && !submitted && <p className="ja-note"><LockKeyhole />{preview ? "Preview only. No application will be sent." : "Your details are shared with the hiring team only when you submit."}</p>}
      </div>
    </main>
  );
}
