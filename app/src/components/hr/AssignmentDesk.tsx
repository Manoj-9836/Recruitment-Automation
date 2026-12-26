import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowUpRight, BriefcaseBusiness, CalendarClock, CalendarDays, Check, ChevronDown, ChevronRight,
  ClipboardCheck, Clock3, CodeXml, FileText, MapPin, MessagesSquare, Sparkles, UserRound, Users, Video,
} from "lucide-react";
import { toast } from "react-toastify";
import { startAssignedSession, type AssignedRole } from "@/lib/api";
import { dateLabel, timeLabel } from "@/data/interviewLoops";
import { RecruiterRoomButtons } from "./HostRoomButton";
import { ends, nextSession, opens, starts } from "./assignmentSchedule";
import "./assignment-desk.css";

type Person = AssignedRole["candidates"][number];
type Session = Person["sessions"][number];
type Props = {
  jobs: AssignedRole[];
  job: AssignedRole;
  people: Person[];
  person?: Person;
  query: string;
  stage: string;
  onSelect: (role: string, person: string, stage: string) => void;
  onScreening: () => void;
  onQuestions: () => void;
  children: ReactNode;
};

const stageName = (type: string) => type === "TR" ? "Technical" : "HR";
const stageLabel = (stage:string) => stage==="HR" || stage==="TR" ? stageName(stage)
  : stage.replace(/_/g," ").toLowerCase().replace(/^./,c=>c.toUpperCase());
const initials = (name: string) => name.trim().split(/\s+/).slice(0,2).map(w=>w[0]).join("").toUpperCase();
const range = (slot: Session) => timeLabel(slot.start) + " – " + timeLabel(slot.start+3);

function Start({slot,person}:{slot:Session; person:Person}) {
  const [busy,setBusy]=useState(false);
  const [opened,setOpened]=useState(false);
  const label=slot.started || opened ? "Rejoin" : "Start";
  async function launch(){
    if(!slot.sessionKey || busy) return;
    const child=window.open("","_blank");
    if(child){
      child.opener=null;
      child.document.title="Opening Zoom";
      child.document.body.textContent="Opening your interview in Zoom…";
    }
    setBusy(true);
    try {
      const link=await startAssignedSession(person.id,slot.sessionKey);
      setOpened(true);
      if(child && !child.closed) child.location.replace(link);
      else window.location.assign(link);
    } catch(error) {
      child?.close();
      const detail=(error as {response?:{data?:{detail?:string}}}).response?.data?.detail;
      toast.error(detail || "Could not open this interview. Refresh your assignments and try again.");
    } finally {setBusy(false);}
  }
  return <button className="ad-start" disabled={busy} onClick={launch}
    aria-label={label+" Zoom interview with "+person.name+" at "+timeLabel(slot.start)}>
    <Video size={16}/>{busy?"Opening…":label}<ArrowUpRight size={14}/>
  </button>;
}

function Avatar({name}:{name:string}) {
  const tone=Array.from(name).reduce((sum,c)=>sum+c.charCodeAt(0),0)%5;
  return <span className="ad-initials" data-tone={tone} aria-hidden="true">{initials(name)}</span>;
}

function Roster({jobs,job,people,person,onSelect,now}:Pick<Props,"jobs"|"job"|"people"|"person"|"onSelect"> & {now:number}) {
  const list=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const container=list.current;
    const current=container?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if(!container || !current) return;
    const {offsetTop:top,offsetHeight:height}=current;
    if(top<container.scrollTop) container.scrollTop=top;
    else if(top+height>container.scrollTop+container.clientHeight) container.scrollTop=top+height-container.clientHeight;
  },[person?.id,people.length]);

  return <aside className="ad-roster">
    <div className="ad-switchers">
      <div className="ad-select">
        <BriefcaseBusiness size={17}/>
        <select aria-label="Role" value={job.id} onChange={e=>onSelect(e.target.value,"","")}>
          {jobs.map(j=><option key={j.id} value={j.id}>{j.title}{j.department||j.location?" · "+(j.department||j.location):""}</option>)}
        </select>
        <ChevronDown size={16}/>
      </div>
      {!!people.length && <div className="ad-select ad-picker">
        <UserRound size={16}/>
        <select aria-label="Candidate" value={person?.id} onChange={e=>onSelect(job.id,e.target.value,"")}>
          {people.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}
        </select>
        <ChevronDown size={16}/>
      </div>}
    </div>
    <h2>Candidates <span>{people.length}</span></h2>
    <div className="ad-list" ref={list}>
      {people.map(c=>{
        const upcoming=c.sessions.filter(s=>s.mine&&s.booked&&ends(s)>now).sort((a,b)=>starts(a)-starts(b))[0];
        return <button key={c.id} aria-pressed={c.id===person?.id} onClick={()=>onSelect(job.id,c.id,upcoming?.type??"")}>
          <Avatar name={c.name}/>
          <span><b>{c.name}</b><small>{upcoming ? dateLabel(upcoming.day)+" · "+timeLabel(upcoming.start) : stageLabel(c.stage)}</small></span>
          {upcoming && opens(upcoming)<=now ? <Video size={16}/> : <ChevronRight size={16}/>}
        </button>;
      })}
    </div>
  </aside>;
}

function InterviewTeam({job}:{job:AssignedRole}) {
  if(!job.team.length) return null;
  return <details className="ad-team" open>
    <summary><Users size={17}/>Interview team<ChevronDown size={16}/></summary>
    <ul>{job.team.map(member=>{
      const mine=job.assignments.some(a=>a.email===member.email && a.type===member.type);
      return <li key={member.email+member.type}>
        <Avatar name={member.name}/>
        <b>{member.name}{mine && <em>You</em>}</b>
        <small>{stageName(member.type)}</small>
      </li>;
    })}</ul>
  </details>;
}

function SessionList({person,now}:{person:Person; now:number}) {
  const days=new Map<string,Session[]>();
  for(const slot of [...person.sessions].sort((a,b)=>starts(a)-starts(b))){
    if(!days.has(slot.day)) days.set(slot.day,[]);
    days.get(slot.day)!.push(slot);
  }
  return <div className="ad-schedule">
    {!days.size && <div className="ad-empty">
      <span><CalendarClock size={28}/></span>
      <h3>No sessions planned yet</h3>
      <p>Interview times will appear here once they’re scheduled.</p>
    </div>}
    {Array.from(days,([day,slots])=><section key={day}>
      <h3 className="ad-day"><CalendarDays size={17}/>{dateLabel(day)}
        <span><Clock3 size={14}/>45 min{slots.length>1?" each":""} · IST</span>
      </h3>
      <ol className="ad-timeline">
        {slots.map((slot,i)=>{
          const past=ends(slot)<=now;
          const ready=slot.mine && slot.booked && opens(slot)<=now && !past && !!slot.sessionKey;
          const status=!slot.booked?"proposed":past?"ended":"booked";
          const Icon=slot.type==="TR"?CodeXml:MessagesSquare;
          return <li key={slot.sessionKey ?? i} className={slot.mine&&!past?"ad-mine":""}>
            <time>{range(slot)}</time>
            <span className="ad-round"><Icon size={18}/></span>
            <div className="ad-interviewer">
              <b>{stageName(slot.type)} interview</b>
              <small>{slot.name}{slot.mine && <em>You</em>}</small>
            </div>
            {ready ? <Start slot={slot} person={person}/> :
              <span className="ad-state" data-status={status}>{!slot.booked?"Proposed":past?"Ended":
                slot.mine && slot.sessionKey ? "Opens "+new Date(opens(slot)).toLocaleTimeString(
                  "en-GB",{timeZone:"Asia/Kolkata",hour:"2-digit",minute:"2-digit"})
                :"Booked"}</span>}
          </li>;
        })}
      </ol>
    </section>)}
    <RecruiterRoomButtons key={person.id} candidateId={person.id}/>
  </div>;
}

function CandidateHeader({person,job,onQuestions,onScreening}:Pick<Props,"job"|"onQuestions"|"onScreening"> & {person:Person}) {
  return <header className="ad-profile">
    <svg aria-hidden="true" className="ad-waves" viewBox="0 0 540 200" preserveAspectRatio="none">
      {Array.from({length:36},(_,i)=><path key={i}
        d={`M0 ${105+i*4} C190 ${-100+i*6} 240 ${390-i*10} 394 ${130-i*3} S510 ${10+i*7} 560 ${-26+i*6}`}/>)}
    </svg>
    <div className="ad-identity">
      <Avatar name={person.name}/>
      <div>
        <div className="ad-name"><h2>{person.name}</h2>{person.stage && <span>{stageLabel(person.stage)}</span>}</div>
        <p><span><BriefcaseBusiness size={15}/>{job.title}</span>{job.location && <span><MapPin size={15}/>{job.location}</span>}</p>
      </div>
    </div>
    <div className="ad-resources">
      {person.screeningScorecard && <button onClick={onScreening}><FileText size={16}/>Screening report</button>}
      <button className="ad-questions" onClick={onQuestions}><Sparkles size={16}/>AI questions<ArrowUpRight size={15}/></button>
    </div>
  </header>;
}

export default function AssignmentDesk({jobs,job,people,person,stage,query,onSelect,onScreening,onQuestions,children}:Props) {
  const [now,setNow]=useState(Date.now);
  const [feedbackFor,setFeedbackFor]=useState<string|null>(null);
  const feedback=feedbackFor!==null && feedbackFor===person?.id;
  if(feedbackFor!==null && !feedback) setFeedbackFor(null);
  useEffect(()=>{
    const tick=()=>setNow(Date.now());
    const timer=window.setInterval(tick,10000);
    window.addEventListener("focus",tick);
    return ()=>{clearInterval(timer);window.removeEventListener("focus",tick);};
  },[]);
  const next=nextSession(jobs,now,query);
  const ready=next && now>=opens(next.slot) && !!next.slot.sessionKey;
  const selected=next && next.candidate.id===person?.id;
  const day=next && new Date(next.slot.day+"T12:00:00");
  function inspectNext(){
    if(!next) return;
    setFeedbackFor(null);
    onSelect(next.role.id,next.candidate.id,next.slot.type);
    // Wait for the selected role and schedule to render, even from an empty role.
    window.requestAnimationFrame(()=>{
      const brief=document.getElementById("ad-brief");
      brief?.focus({preventScroll:true});
      brief?.scrollIntoView({block:"nearest"});
    });
  }
  return <div className="ad-desk">
    {next && day && <section className="ad-feature" aria-label="Next assigned interview">
      <div className="ad-ticket"><b>{day.toLocaleDateString("en",{month:"short"})}</b>{day.getDate()}</div>
      <div className="ad-title">
        <small><i/>{ready?"Ready to join":"Up next"} · {stageName(next.slot.type)} interview</small>
        <h2>{next.candidate.name}<span>{next.role.title}</span></h2>
      </div>
      <div className="ad-when"><Clock3 size={16}/>{range(next.slot)} IST</div>
      {ready ? <Start key={next.slot.sessionKey} slot={next.slot} person={next.candidate}/> :
        <button className="ad-review" onClick={inspectNext}>{selected?"View schedule":"View candidate"}<ChevronRight size={15}/></button>}
    </section>}
    <div className="ad-columns">
      <div className="ad-sidebar">
        <Roster {...{jobs,job,people,person,onSelect,now}}/>
        <InterviewTeam job={job}/>
      </div>
      {person ? <section id="ad-brief" tabIndex={-1} className="ad-brief">
        <CandidateHeader {...{person,job,onScreening,onQuestions}}/>
        <div className="ad-tabs">
          <button aria-pressed={!feedback} onClick={()=>setFeedbackFor(null)}><CalendarDays size={17}/>Sessions <b>{person.sessions.length}</b></button>
          {children && <button aria-pressed={feedback} onClick={()=>setFeedbackFor(person.id)}><ClipboardCheck size={17}/>Feedback{person.feedback[stage] && <Check size={14}/>}</button>}
          <div className="ad-select">
            <select aria-label="Your stage" value={stage} onChange={e=>onSelect(job.id,person.id,e.target.value)}>
              {job.assignments.map(a=><option key={a.type} value={a.type}>{stageName(a.type)} stage</option>)}
            </select>
            <ChevronDown size={15}/>
          </div>
        </div>
        {feedback ? children : <SessionList person={person} now={now}/>}
      </section> : <div className="ad-empty">
        <span><Users size={28}/></span><h3>No candidates yet</h3><p>Applicants for {job.title} will appear here.</p>
      </div>}
    </div>
  </div>;
}
