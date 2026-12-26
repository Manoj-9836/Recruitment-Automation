import { useState } from "react";
import {
  ArrowUpRight, BriefcaseBusiness, CalendarDays, ChartNoAxesColumn,
  CodeXml, CopyPlus, FileText, FolderSearch, MapPin, Megaphone, Palette, Pencil,
  Plus, Search, Target, Trash2, Users, X,
} from "lucide-react";
import CopyJobLink from "./CopyJobLink";
import DeskPager from "@/components/common/DeskPager";
import { useCompactDesk, useDeskPage } from "@/hooks/use-desk-page";
import { DeskHeading } from "@/components/layout/DeskShell";
import { stages, type Dossier } from "@/data/hiringDesk";
import type { JobPosting } from "@/types/recruitment";

interface Props {
  jobs: JobPosting[];
  people: Dossier[];
  preview: boolean;
  onCreateJob: () => void;
  onCloneJob?: (job: JobPosting) => void;
  onEditJob: (j: JobPosting, section?: "recruiters") => void;
  onJobSelect: (j: JobPosting) => void;
  onDeleteJob?: (j: JobPosting) => void;
}

function roleIcon(job: JobPosting) {
  const name = job.title + " " + job.department;
  if (/design|research|creative/i.test(name)) return Palette;
  if (/data|analyst|finance/i.test(name)) return ChartNoAxesColumn;
  if (/developer|engineer|software|devops|technology/i.test(name)) return CodeXml;
  if (/sales|marketing|growth/i.test(name)) return Megaphone;
  if (/recruit|human resources|people|support/i.test(name)) return Users;
  return BriefcaseBusiness;
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { day:"numeric", month:"short", year:"numeric" });
function deadline(value: JobPosting["applicationDeadline"]) {
  if (!value) return "No deadline";
  const date = new Date(value + "T00:00:00");
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date);
}

function RoleFile({ job, applicants, onEdit, onOpen, onDelete, onClone }: {
  onClone?: () => void;
  job: JobPosting; applicants: Dossier[]; onEdit: (section?: "recruiters") => void;
  onOpen: () => void; onDelete?: () => void;
}) {
  const closed = job.isActive === false;
  const team = job.assignments ?? [];
  const counts = stages.map(stage => applicants.filter(p => p.stage === stage).length);
  const total = counts.reduce((a,b) => a + b, 0);
  return <article className="jobs-file" aria-label="Selected job">
    <header>
      <div className="jobs-file-top">
        <span className="jobs-state" data-closed={closed}>{closed ? "Closed" : "Active"}</span>
        <span className="jobs-dept">{job.department || "No department"}</span>
        <div className="jobs-file-actions">
          {onClone && <button type="button" className="paper-button" onClick={onClone}><CopyPlus size={15}/> Clone job</button>}
          <button className="paper-button" onClick={()=>onEdit()}><Pencil size={15}/> Edit job</button>
        </div>
      </div>
      <h2>{job.title}</h2>
      <p className="jobs-meta">
        <span><MapPin/>{job.location || "Location unspecified"}</span>
        <span><BriefcaseBusiness/>{job.workType || "Type unspecified"}</span>
      </p>
    </header>
    <dl className="jobs-facts">
      <div><dt><CalendarDays/>Application deadline</dt><dd>{deadline(job.applicationDeadline)}</dd></div>
      <div><dt><Target/>ATS threshold</dt><dd>{job.requiredAts}%</dd></div>
      <div><dt><FileText/>Screening tests</dt><dd>{job.assessmentPlan?.length ?? job.interviewRounds?.length ?? "—"}</dd></div>
    </dl>
    <section className="jobs-pipeline">
      <h3>Hiring pipeline <span>{total} {total === 1 ? "candidate" : "candidates"}</span></h3>
      <ol>
        {stages.map((stage,i)=><li key={stage}>
          <b>{counts[i]}</b><span>{stage}</span>
          <div><i style={{width: (counts[i] / Math.max(...counts, 1)) * 100 + "%"}}/></div>
        </li>)}
      </ol>
    </section>
    <section className="jobs-team">
      <h3>Hiring team</h3>
      {team.length ? <ul>{team.map(r=><li key={r.email + r.type}>
        <b aria-hidden="true">{r.name.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join("").toUpperCase()}</b>
        <div><strong title={r.name}>{r.name}</strong>
          <small>{r.type === "TR" ? "Technical interview" : "HR interview"}</small></div>
      </li>)}</ul> : <p>No recruiters assigned. <button onClick={()=>onEdit("recruiters")}>Add recruiters</button></p>}
    </section>
    <footer>
      {onDelete && <button type="button" className="jobs-trash jobs-icon" aria-label={"Delete " + job.title} title="Delete job" onClick={onDelete}><Trash2 size={16}/></button>}
      {!closed && job.applySlug && <CopyJobLink slug={job.applySlug} />}
      <button className="ink-button" onClick={onOpen}>Job details <ArrowUpRight size={16}/></button>
    </footer>
  </article>;
}

export default function JobsWorkspace({ jobs, people, preview, onCreateJob, onCloneJob, onEditJob, onJobSelect, onDeleteJob }: Props) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("All jobs");
  const [department, setDepartment] = useState("");
  const [location, setLocation] = useState("");
  const [selected, setSelected] = useState("");
  const compact = useCompactDesk();
  const filtered = jobs.filter(j =>
    (status === "All jobs" || (status === "Active") === (j.isActive !== false)) &&
    (!department || j.department === department) && (!location || j.location === location) &&
    [j.title,j.department,j.location,j.workType,j.id,...(j.assignments ?? []).map(r=>r.name)]
      .join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const pages = useDeskPage(filtered, compact ? 5 : 7);
  const active = pages.rows.find(j=>j.id===selected) ?? pages.rows[0];
  const openCount = jobs.filter(j=>j.isActive !== false).length;
  const totals = [jobs.length,openCount,jobs.length-openCount];
  const applicants = new Map<string,Dossier[]>();
  for (const person of people) {
    const key = preview ? person.role : person.jobId;
    if (!key) continue;
    if (!applicants.has(key)) applicants.set(key,[]);
    applicants.get(key)!.push(person);
  }
  const pool = (j:JobPosting) => applicants.get(preview ? j.title : j.id) ?? [];
  function resetPage() {
    pages.setPage(0);
    setSelected("");
  }
  function clearFilters() {
    setQuery(""); setStatus("All jobs"); setLocation(""); setDepartment(""); resetPage();
  }
  return <div className="jobs-home">
    <DeskHeading title="Jobs"
      subtitle={openCount + (openCount === 1 ? " active job" : " active jobs") + " · " + (jobs.length-openCount) + " closed" + (preview ? " · Sample data" : "")}
      action={<>
        <label className="desk-search"><Search size={16}/>
          <input type="search" placeholder="Search jobs or recruiters" aria-label="Search jobs or recruiters"
            value={query} onChange={e=>{setQuery(e.target.value);resetPage();}}/>
          {query && <button aria-label="Clear search" onClick={()=>{setQuery("");resetPage();}}><X size={15}/></button>}
        </label>
        <button className="ink-button" onClick={onCreateJob}><Plus size={17}/> Create job</button>
      </>}/>
    <div className="jobs-controls">
      <div className="jobs-status" role="group" aria-label="Filter by job status">
        {["All jobs","Active","Closed"].map((s,i)=>
          <button key={s} aria-pressed={s===status} onClick={()=>{setStatus(s);resetPage();}}>{s}<span>{totals[i]}</span></button>)}
      </div>
      <div className="jobs-filters">
        <select aria-label="Department" value={department} onChange={e=>{setDepartment(e.target.value);resetPage();}}>
          <option value="">All departments</option>
          {[...new Set(jobs.map(j=>j.department).filter(Boolean))].sort().map(d=><option key={d}>{d}</option>)}
        </select>
        <select aria-label="Location" value={location} onChange={e=>{setLocation(e.target.value);resetPage();}}>
          <option value="">All locations</option>
          {[...new Set(jobs.map(j=>j.location).filter(Boolean))].sort().map(l=><option key={l}>{l}</option>)}
        </select>
        {(department || location) && <button className="jobs-icon" aria-label="Clear filters" onClick={clearFilters}><X size={17}/></button>}
      </div>
    </div>
    {active ? <div className="jobs-layout">
      <section className="jobs-list" aria-label="Job postings">
        <div className="jobs-list-head"><span>Job title</span><span>Applicants</span></div>
        {pages.rows.map(j=>{
          const Icon = roleIcon(j);
          const current = j.id === active.id;
          const closed = j.isActive === false;
          return <div key={j.id} className="jobs-row" data-current={!compact && current}>
            <button className="jobs-select" onClick={()=> compact || current ? onJobSelect(j) : setSelected(j.id)}
              aria-pressed={compact ? undefined : current} aria-label={(compact || current ? "Open " : "Preview ") + j.title}>
              <span className="jobs-symbol" data-icon={Icon.displayName}><Icon size={20} strokeWidth={1.8}/></span>
              <span className="jobs-title">
                <span className="jobs-name">
                  <strong title={j.title}>{j.title}</strong>
                  {current && !compact && <ArrowUpRight size={16} aria-hidden="true"/>}
                </span>
                <small>{[j.department,j.location].filter(Boolean).join(" · ") || j.workType || "No department"}</small>
              </span>
              <span className="jobs-state" data-closed={closed}>{closed ? "Closed" : "Active"}</span>
              <span className="jobs-count"><Users size={15}/>{pool(j).length}</span>
            </button>
            {compact && onCloneJob && <button type="button" className="jobs-icon jobs-clone-row" aria-label={"Clone " + j.title} title="Clone job"
              onClick={()=>{setSelected(j.id);onCloneJob(j);}}><CopyPlus size={16}/></button>}
            <button className="jobs-icon" aria-label={"Edit " + j.title} title="Edit job" onClick={()=>{setSelected(j.id);onEditJob(j);}}><Pencil size={15}/></button>
          </div>;
        })}
        <DeskPager {...pages} label="jobs"/>
      </section>
      {!compact && <RoleFile key={active.id} job={active} applicants={pool(active)} onEdit={section=>onEditJob(active,section)}
        onClone={onCloneJob ? ()=>onCloneJob(active) : undefined}
        onOpen={()=>onJobSelect(active)} onDelete={onDeleteJob ? ()=>onDeleteJob(active) : undefined}/>}
    </div> : <section className="jobs-empty">
      <FolderSearch size={34}/>
      <h2>{jobs.length ? "No matching jobs" : "Create your first job"}</h2>
      <p>{jobs.length ? "Try a different title, department or location." : "Add the role, choose screening tests and assign your hiring team."}</p>
      <button className="ink-button" onClick={jobs.length ? clearFilters : onCreateJob}>{jobs.length ? "Clear filters" : "Create job"}</button>
    </section>}
  </div>;
}
