import { useState, useEffect } from "react";
import { ArrowRight, ArrowUpRight, BriefcaseBusiness, CalendarDays, CalendarClock, CheckCheck, ChevronRight, Clock3, MessagesSquare, Users } from "lucide-react";
import type { AssignedRole } from "@/lib/api";
import { dateLabel, timeLabel } from "@/data/interviewLoops";
import { useCompactDesk, useDeskPage } from "@/hooks/use-desk-page";
import DeskPager from "@/components/common/DeskPager";

type Props = {
  jobs: AssignedRole[];
  openAssignment: (jobId?: string, candidateId?: string, stage?: string) => void;
};

const stageGroups = [
  { label: "Applied", stages: ["applied", "processing", "pending"] },
  { label: "Screen", stages: ["screen"] },
  { label: "Interview", stages: ["interview", "onsite", "selected", "interview_completed"] },
  { label: "Offer", stages: ["offer"] },
  { label: "Hired", stages: ["hired"] },
];
const interviewType = (type:string) => type==="TR"?"Technical interview":type==="HR"?"HR interview":"Interview";

export default function RecruiterOverview({ jobs, openAssignment }: Props) {
  const candidates = jobs.flatMap(job => job.candidates);
  const groups = stageGroups.map(group => ({
    ...group, count: candidates.filter(c => group.stages.includes(c.stage.toLowerCase())).length,
  }));
  const largest = Math.max(1, ...groups.map(g => g.count));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const sessions = jobs.flatMap(job => job.candidates.flatMap(candidate =>
    candidate.sessions.filter(slot=>slot.mine).map(slot => ({ ...slot, candidate, job,
      timestamp: Date.parse(slot.day + "T" + timeLabel(slot.start) + ":00+05:30") }))
  )).filter(slot => slot.timestamp + 45*60000 > now).sort((a,b) => a.timestamp-b.timestamp);
  const assigned = jobs.filter(job=>job.assignments.length);
  const next = sessions.find(s=>s.booked) ?? sessions[0];
  const nextDay = next && new Date(next.day+"T12:00:00");
  const compact = useCompactDesk();
  const [panel,setPanel]=useState("agenda");
  const [bookingsOnly,setBookingsOnly]=useState(false);
  const agenda = useDeskPage(bookingsOnly?sessions.filter(s=>s.booked):sessions, compact ? 3 : 4);
  const roles = useDeskPage(assigned, compact ? 2 : 3);
  const metrics = [
    { label: "Applicants", value: candidates.length, icon: Users },
    { label: "In interview", value: groups[2].count, icon: MessagesSquare },
    { label: "Booked interviews", value: sessions.filter(s=>s.booked).length, icon: CalendarDays },
    { label: "Hired", value: groups[4].count, icon: CheckCheck },
  ];

  return <div className="ro-overview">
    <div className="ro-lead">
      <section className="ro-focus" aria-label={next?"Featured interview":"Assignment summary"}>
        <div className="ro-focus-copy">
          <span className="ro-focus-label">{next?<CalendarClock size={16}/>:<BriefcaseBusiness size={16}/>}
            {next?(next.booked?"Next booked interview":"Next proposed interview"):"Assigned roles"}
          </span>
          <h2>{next?next.candidate.name:assigned.length===1?assigned[0].title:assigned.length?assigned.length+" roles assigned":"No assigned roles yet"}</h2>
          <p>{next?next.job.title+" · "+interviewType(next.type):assigned.length?"No upcoming interviews for these roles.":"Your roles and interview schedule will appear here once assigned."}</p>
          {(next || assigned.length>0) && <button className="ro-focus-action" onClick={()=>next?openAssignment(next.job.id,next.candidate.id,next.type):openAssignment(assigned.length===1?assigned[0].id:undefined)}>
            {next?"Open candidate":"Review assignments"}<ArrowUpRight size={16}/></button>}
        </div>
        {next && nextDay && <div className="ro-date-ticket" aria-label={dateLabel(next.day)+" at "+timeLabel(next.start)+" IST"}>
          <span>{nextDay.toLocaleDateString(undefined,{weekday:"short",month:"short"})}</span>
          <strong>{nextDay.getDate()}</strong><small><Clock3 size={13}/>{timeLabel(next.start)} IST</small>
        </div>}
      </section>
      <section className="recruiter-kpis" aria-label="Recruiting summary">{metrics.map(({label,value,icon:Icon})=>
        <div className="ro-metric" key={label}><i><Icon size={17}/></i><div><strong>{value}</strong><span>{label}</span></div></div>
      )}</section>
    </div>
    <nav className="ro-mobile-panels" aria-label="Overview sections">
      {Object.entries({agenda:"Interviews",pipeline:"Pipeline",roles:"My roles"}).map(([id,label])=><button key={id} aria-pressed={panel===id} onClick={()=>setPanel(id)}>{label}</button>)}
    </nav>
    <div className="ro-grid" data-panel={panel}>
      <section className="ro-panel ro-agenda">
        <header className="ro-section-heading"><h2>Interview agenda</h2>
          <label className="ro-agenda-filter"><span className="sr-only">Interview status</span><select value={bookingsOnly?"booked":"all"} onChange={e=>{setBookingsOnly(e.target.value==="booked");agenda.setPage(0);}}><option value="all">All sessions</option><option value="booked">Booked only</option></select></label>
        </header>
        {agenda.rows.length ? <ol>{agenda.rows.map((s,i)=><li key={[s.job.id,s.candidate.id,s.day,s.start,s.type,i].join("|")}>
          <button onClick={()=>openAssignment(s.job.id,s.candidate.id,s.type)}>
            <time dateTime={s.day+"T"+timeLabel(s.start)+":00+05:30"}><strong>{timeLabel(s.start)}</strong><small>{dateLabel(s.day)}</small></time>
            <span className="ro-person"><b>{s.candidate.name}</b><small>{interviewType(s.type)} · {s.name}</small></span>
            <span className={"ro-status"+(s.booked?" is-booked":"")}>{s.booked?"Booked":"Proposed"}</span><ChevronRight size={15}/>
          </button>
        </li>)}</ol> : <div className="ro-empty"><CalendarDays/><p>{bookingsOnly?"No booked interviews coming up.":"No upcoming interviews."}</p></div>}
        {agenda.rows.length>0 && <small className="ro-zone">Interview times in IST</small>}
        <DeskPager {...agenda} label="upcoming interviews"/>
      </section>
      <section className="ro-panel ro-pipeline">
        <header className="ro-section-heading"><h2>Hiring pipeline</h2><span>{candidates.length} applicants</span></header>
        <ol className="ro-distribution">{groups.map(({label,count})=><li key={label}><span>{label}</span>
          <i aria-hidden="true"><em style={{width:100*count/largest+"%"}}/></i><b>{count}</b></li>)}</ol>
      </section>
      <section className="ro-panel ro-roles">
        <header className="ro-section-heading"><h2>My roles</h2><button className="ro-link" onClick={()=>openAssignment()}>View assignments <ArrowRight size={15}/></button></header>
        {roles.rows.length ? <ul>{roles.rows.map(job=><li key={job.id}><button onClick={()=>openAssignment(job.id)}>
          <span className="ro-role-icon"><BriefcaseBusiness size={16}/></span><span className="ro-person"><b>{job.title}</b><small>{[job.assignments.map(a=>a.type).join(" / "),job.department,job.location].filter(Boolean).join(" · ")}</small></span>
          <span className="ro-role-count">{job.candidates.length} {job.candidates.length===1?"applicant":"applicants"}</span><ChevronRight size={14}/>
        </button></li>)}</ul> : <p className="ro-empty">You have no recruiter assignments.</p>}
        <DeskPager {...roles} label="assigned roles"/>
      </section>
    </div>
  </div>;
}
