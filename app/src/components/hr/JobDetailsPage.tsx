import { useEffect, useState } from "react";
import {
  ArrowLeft, ArrowUpRight, BriefcaseBusiness, Building2, CalendarDays,
  CopyPlus, FileText, IndianRupee, MapPin, Pencil, Target, Trash2,
} from "lucide-react";
import type { JobPosting } from "@/types/recruitment";
import type { Dossier } from "@/data/hiringDesk";
import { formatSalaryBand } from "@/lib/offerSalary";
import { useCompactDesk } from "@/hooks/use-desk-page";
import JobQuestions from "./JobQuestions";
import JobApplicants from "./JobApplicants";
import JobTeam from "./JobTeam";
import CopyJobLink from "./CopyJobLink";
import "./job-details.css";

export default function JobDetailsPage({
  job, applicants, live, onBack, onOpenApplicant, onEdit, onDelete, onClone,
}: {
  job: JobPosting;
  applicants: Dossier[];
  live: boolean;
  onBack: () => void;
  onOpenApplicant: (id: string) => void;
  onEdit: (step?: "recruiters") => void;
  onClone?: () => void;
  onDelete?: () => void;
}) {
  const compact = useCompactDesk();
  const [showFile, setShowFile] = useState(false);
  const salaryBand = formatSalaryBand(job);
  const closed = job.isActive === false;
  const slug = !closed && job.applySlug;
  const deadline = job.applicationDeadline && new Date(job.applicationDeadline + "T00:00:00");

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  return (
    <>
      <header className="job-heading">
        <div className="job-heading-top">
          <button className="back-link" onClick={onBack}>
            <ArrowLeft size={16} /> All jobs
          </button>
          <span className="jobs-state" data-closed={closed}>{closed ? "Closed" : "Active"}</span>
        </div>
        <div className="job-heading-copy">
          <h1>{job.title}</h1>
          <div className="jobs-meta">
            {job.department && <span><Building2 />{job.department}</span>}
            {job.location && <span><MapPin />{job.location}</span>}
            {job.workType && <span><BriefcaseBusiness />{job.workType}</span>}
          </div>
        </div>
        <div className="job-actions">
          {slug && <CopyJobLink slug={slug} />}
          {onClone && <button type="button" className="paper-button" onClick={onClone}>
            <CopyPlus size={15} /> Clone job
          </button>}
          <button className="ink-button" onClick={() => onEdit()}>
            <Pencil size={15} /> Edit job
          </button>
        </div>
      </header>

      {compact && (
        <nav className="job-panes" aria-label="Job sections">
          <button aria-pressed={!showFile} onClick={() => setShowFile(false)}>Applicants ({applicants.length})</button>
          <button aria-pressed={showFile} onClick={() => setShowFile(true)}>Job file</button>
        </nav>
      )}
      <div className="job-columns">
        <div hidden={compact && showFile}>
          <JobApplicants people={applicants} threshold={job.requiredAts} onOpen={onOpenApplicant} />
        </div>
        <aside className="job-file" aria-label="Job file" hidden={compact && !showFile}>
          <section className="job-terms">
            <h2>Job file</h2>
            <dl>
              <div>
                <dt><CalendarDays />Deadline</dt>
                <dd>{deadline && !Number.isNaN(deadline.getTime())
                  ? deadline.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
                  : "No deadline"}</dd>
              </div>
              <div>
                <dt><Target />ATS threshold</dt>
                <dd>{job.requiredAts}%</dd>
              </div>
              {salaryBand && (
                <div>
                  <dt>{!job.salaryCurrency || job.salaryCurrency === "INR" ? <IndianRupee /> : <BriefcaseBusiness />}Salary band</dt>
                  <dd>{salaryBand}</dd>
                </div>
              )}
            </dl>
            <div className="job-resources">
              {job.jdFileUrl && (
                <a href={job.jdFileUrl} target="_blank" rel="noreferrer">
                  <FileText size={15} /> Job description
                </a>
              )}
              {slug && (
                <a href={"?apply=" + encodeURIComponent(slug)} target="_blank" rel="noreferrer">
                  Application form <ArrowUpRight size={15} />
                </a>
              )}
              {!live && (
                <a href={"?previewApplication=" + encodeURIComponent(job.id)}>
                  Preview application form <ArrowUpRight size={15} />
                </a>
              )}
            </div>
          </section>
          {live && <JobQuestions jobId={job.id} />}
          <JobTeam job={job} live={live} onManage={() => onEdit("recruiters")} />
          {onDelete && (
            <footer>
              <button className="danger-link" onClick={onDelete}>
                <Trash2 size={14} /> Delete job
              </button>
            </footer>
          )}
        </aside>
      </div>
    </>
  );
}
