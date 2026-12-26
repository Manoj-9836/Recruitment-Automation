import { useState, type ReactNode } from "react";
import { ArrowRight, BriefcaseBusiness, CalendarDays, Check, ChevronRight, ClipboardList, FileText, LockKeyhole, LogOut } from "lucide-react";
import { DeskMark } from "@/components/layout/DeskShell";
import CandidatePortrait from "@/components/common/CandidatePortrait";
import DeskPager from "@/components/common/DeskPager";
import { useCompactDesk, useDeskPage } from "@/hooks/use-desk-page";
import { stages, toDossier } from "@/data/hiringDesk";
import type { JobPosting, ResumeCandidate } from "@/types/recruitment";
import type { RoundScore } from "@/lib/api";

export type CandidateTab = "Applications" | "Assessments" | "Interviews";
const sections = [{label:"Applications",icon:BriefcaseBusiness},{label:"Assessments",icon:ClipboardList},{label:"Interviews",icon:CalendarDays}] as const;
const stageNames = { Applied:"Applied", Screen:"Screening", Interview:"Interview", Onsite:"Onsite", Offer:"Offer", Hired:"Hired", Archived:"Closed" };
const dateLabel = (date?:string|null) => date && Number.isFinite(Date.parse(date)) ? new Date(date).toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"}) : "";

type Props = {
  applications:ResumeCandidate[]; selected:ResumeCandidate|null; role?:JobPosting; tab:CandidateTab;
  onSelect:(application:ResumeCandidate)=>void; onTab:(tab:CandidateTab)=>void; onLogout:()=>void;
  rounds:string[]; scores:RoundScore[]; completed:number; processing:number|null; loading:boolean; scoreError:boolean;
  onRetry:()=>void; onStart:(i:number)=>void; screening:ReactNode; interviews:ReactNode;
};

export default function CandidateWorkspace(props:Props) {
  const {selected,role,applications,tab,onTab} = props;
  const [query,setQuery]=useState("");
  const filtered=applications.filter(a=>a.jobRole.toLowerCase().includes(query.trim().toLowerCase()));
  const compact=useCompactDesk();
  const files=useDeskPage(filtered,compact?3:4);
  const dossier=selected ? toDossier(selected) : null;
  const stage=dossier?.stage ?? "Applied";
  const screening=stage==="Screen";
  const finished=selected?.status==="interview_completed";
  const actionable=screening || (selected?.status==="selected" && props.completed<props.rounds.length && !["Archived","Hired","Offer"].includes(stage));
  const hasResults=finished || props.scores.length>0;
  const hasNextAction=actionable || hasResults || stage==="Interview" || stage==="Onsite";
  const nextTab=actionable||hasResults?"Assessments":"Interviews";
  const nextLabel=screening?"View screening tests":actionable?"View assessments":hasResults?"View round results":"View interviews";
  return <main className="candidate-home">
    <header className="cw-bar">
      <div className="cw-brand"><DeskMark/><b>HireFlow</b><span>Candidate portal</span></div>
      <nav aria-label="Candidate workspace" className="cw-nav">{sections.map(({label,icon:Icon})=>
        <button key={label} aria-current={tab===label?"page":undefined} onClick={()=>onTab(label)}><Icon size={16}/>{label}</button>)}</nav>
      <button className="cw-exit" onClick={props.onLogout}><LogOut size={16}/>Sign out</button>
    </header>
    <div className="cw-content">
      <header className="cw-heading"><div><h1>My {tab.toLowerCase()}</h1>
        <p>{tab==="Applications" ? (selected?.candidateName || "Candidate portal") : selected?.jobRole}</p></div>
        {tab==="Applications" ? <span className="cw-date"><CalendarDays size={15}/>{new Date().toLocaleDateString(undefined,{weekday:"short",month:"short",day:"numeric"})}</span>
          : applications.length>1 && <label className="cw-select">Application<select value={selected?.id ?? ""} onChange={e=>{const next=applications.find(a=>a.id===e.target.value);if(next)props.onSelect(next);}}>{applications.map(a=><option key={a.id} value={a.id}>{a.jobRole} · {dateLabel(a.appliedAt)||a.id}</option>)}</select></label>}
      </header>
      {!selected || !dossier ? <section className="cw-panel cw-empty"><FileText/><h2>No applications on file</h2></section> :
        tab==="Applications" ? <div className="cw-overview">
          <div className="cw-main">
            <section className="cw-cover" aria-label="Selected application">
              <div className="cw-cover-copy"><span className="cw-badge"><i/>{stageNames[stage]}</span>
                <h2>{selected.jobRole}</h2><p>{[role?.department,role?.location,role?.workType].filter(Boolean).join(" · ") || (selected.appliedAt?"Applied "+dateLabel(selected.appliedAt):"Application on file")}</p>
                {hasNextAction && <button className="cw-primary" onClick={()=>onTab(nextTab)}>{nextLabel}<ArrowRight size={16}/></button>}
              </div>
              <div className="cw-file-art" aria-hidden="true"><div className="cw-photo"><i/><CandidatePortrait name={selected.candidateName} gender={dossier.gender}/><span>{selected.candidateName}</span></div></div>
            </section>
            <section className="cw-panel cw-progress"><header className="cw-panel-head"><h2>Application progress</h2>{selected.stageEnteredAt && <small>Updated {dateLabel(selected.stageEnteredAt)}</small>}</header>
              {stage==="Archived"?<p>This application is closed.</p>:<ol>{stages.map((s,i)=>{
                const current=stages.indexOf(stage);
                return <li key={s} data-state={i<current?"past":i===current?"now":"future"} aria-current={i===current?"step":undefined}><i>{i<current?<Check size={13}/>:i===current?<b/>:null}</i><span>{stageNames[s]}</span></li>;
              })}</ol>}
            </section>
          </div>
          <aside className="cw-panel cw-files"><header className="cw-panel-head"><h2>Application files</h2><span className="cw-count">{applications.length}</span></header>
            {applications.length>4 && <input type="search" className="cw-search" aria-label="Find an application" placeholder="Find a role" value={query} onChange={e=>{setQuery(e.target.value);files.setPage(0);}}/>}
            <ul>{files.rows.map(a=><li key={a.id}><button aria-pressed={a.id===selected.id} onClick={()=>props.onSelect(a)}>
              <span className="cw-file-icon"><FileText size={20}/></span><span><b>{a.jobRole}</b><small>{[stageNames[toDossier(a).stage],dateLabel(a.appliedAt)||a.id].join(" · ")}</small></span><ChevronRight size={16}/></button></li>)}</ul>
            {!filtered.length && <p className="cw-muted">No matching roles.</p>}<DeskPager {...files} label="applications"/>
          </aside>
        </div> : tab==="Interviews"?props.interviews : screening ? <div className="cw-screening">{props.screening}</div> :
        <section className="cw-panel cw-assess"><header className="cw-panel-head"><h2>Assessment rounds</h2><span className="cw-count">{Math.min(props.completed,props.rounds.length)} / {props.rounds.length}</span></header>
          {!role ? <p>Round details are unavailable for this application.</p> : props.scoreError ? <p role="alert">Could not load your round results. <button className="cw-link" onClick={props.onRetry}>Try again</button></p> : props.loading ? <p role="status">Loading round progress…</p> :
          <ol>{props.rounds.map((round,i)=>{
            const score=props.scores.find(s=>s.roundIndex===i);
            const complete=finished || i<props.completed;
            const ready=actionable && i===props.completed && props.processing===null;
            const state=complete?"Completed":props.processing===i?"Processing":ready?"Ready":"Locked";
            return <li key={i} data-ready={ready}><span className="cw-round-icon">{complete?<Check size={18}/>:ready?<ClipboardList size={18}/>:<LockKeyhole size={16}/>}</span>
              <div><small>Round {i+1} · {state}</small><h3>{round}</h3>{score && <p>{score.correctAnswers} of {score.totalQuestions} correct · {score.percentage}%</p>}</div>
              {ready && <button className="cw-primary" onClick={()=>props.onStart(i)}>Start assessment <ArrowRight size={15}/></button>}</li>;
          })}</ol>}
        </section>}
    </div>
  </main>;
}
