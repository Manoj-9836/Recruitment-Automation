import AssignmentDesk from "./AssignmentDesk";
import { nextSession } from "./assignmentSchedule";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Bell, BriefcaseBusiness, CalendarDays, Check, Clock3, FileText, Search, LayoutDashboard, LogOut, ClipboardCheck, UserRound, PanelLeft } from "lucide-react";
import RecruiterOverview from "./RecruiterOverview";
import RecruiterQuestions from "./RecruiterQuestions";
import { DeskMark } from "@/components/layout/DeskShell";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import ScreeningScorecard from "@/components/screening/ScreeningScorecard";
import {
  assignedRoles,
  assignedEvaluation,
  confirmAvailability,
  deleteBusyTime,
  fetchAvailability,
  saveBusyTime,
  saveStageFeedback,
  setupAccount,
  type AssignedRole,
  type AvailabilityResponse,
  type BusyTime,
  type BusyTimeInput,
} from "@/lib/api";
import { competencies } from "@/hooks/use-recruiter-decisions";
import "./recruiter-workspace.css";
import "./recruiter-layout.css";

type Applicant = AssignedRole["candidates"][number];
export function AccountSetup({token,audience,onDone}:{token:string;audience:"candidate"|"recruiter";onDone:(email:string)=>void}) {
  const [password,setPassword]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  async function submit(event:FormEvent) {
    event.preventDefault();
    setBusy(true);
    try { onDone(await setupAccount(token,password,audience)); }
    catch { setError("Could not set up this account. Check the invitation or ask the role administrator for a new link."); }
    finally { setBusy(false); }
  }
  return <main className="portal-canvas recruiter-setup"><form className="desk-panel desk-form" onSubmit={submit}>
    <span className="portal-brand"><DeskMark/> HireFlow</span>
    <h1>Set up {audience} access</h1>
    <label className="field-label">Choose a password<input type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)}/></label>
    <small>Use at least 12 characters.</small>
    {error && <p role="alert">{error}</p>}
    <button className="ink-button" disabled={busy}>{busy?"Setting up…":"Create account"}</button>
    <button type="button" className="back-link" onClick={()=>onDone("")}>Return to sign in</button>
  </form></main>;
}

type FeedbackDraft={ratings:number[];note:string};
function Feedback({person,stage,onSaved,drafts}:{person:Applicant;stage:string;onSaved:()=>void;drafts:Map<string,FeedbackDraft>}) {
  const key=person.id+"|"+stage;
  const card=drafts.get(key) ?? person.feedback[stage];
  const [ratings,setRatings]=useState(card?.ratings ?? competencies.map(()=>0));
  const [note,setNote]=useState(card?.note ?? "");
  const [status,setStatus]=useState(drafts.has(key)?"Unsaved changes":"");
  const [busy,setBusy]=useState(false);
  async function submit(event:FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await saveStageFeedback(person.id,stage,ratings,note);
      drafts.delete(key);
      setStatus("Feedback saved to Debrief.");
      onSaved();
    } catch { setStatus("Could not save feedback. Refresh your assignments and try again."); }
    finally { setBusy(false); }
  }
  return <form className="recruiter-card ro-panel desk-form" onSubmit={submit}>
    <div className="ro-card-title">
      <span><ClipboardCheck size={18}/></span><h2>Interview scorecard</h2>
      <small>{ratings.filter(Boolean).length} of {competencies.length} rated</small>
    </div>
    <div className="ro-scores">{competencies.map((name,i)=><fieldset key={name}>
      <legend>{name}</legend><div className="ro-score-choices">{[1,2,3,4,5].map(n=><label key={n}>
        <input type="radio" name={name} value={n} aria-label={n+" out of 5"} checked={ratings[i]===n} required disabled={busy}
          onChange={()=>{const next=ratings.map((v,j)=>j===i?n:v);setRatings(next);drafts.set(key,{ratings:next,note});setStatus("Unsaved changes");}}/>
        <span>{n}</span></label>)}</div>
    </fieldset>)}</div>
    <label className="field-label">Interview notes<textarea disabled={busy} maxLength={700} rows={3} placeholder="Add observations and examples from the interview…" value={note} onChange={e=>{setNote(e.target.value);drafts.set(key,{ratings,note:e.target.value});setStatus("Unsaved changes");}}/></label>
    <div className="recruiter-actions"><button className="ink-button" disabled={busy}>{busy?"Saving…":"Save feedback"}</button><span role="status">{status}</span></div>
  </form>;
}

const weekdays=["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
const localTimezone=Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
const localToday=()=>{const today=new Date();today.setMinutes(today.getMinutes()-today.getTimezoneOffset());return today.toISOString().slice(0,10);};
const calendarDate=(date:Date)=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
const displayTime=(value:string)=>{
  const [hours,minutes]=value.split(":").map(Number);
  return `${String(hours%12||12).padStart(2,"0")}:${String(minutes).padStart(2,"0")} ${hours<12?"AM":"PM"}`;
};
const emptyBusyForm=():BusyTimeInput=>({
  kind:"once",
  day:localToday(),
  weekday:null,
  startTime:"09:00",
  endTime:"10:00",
  timezone:localTimezone,
  label:"Busy",
});

function AvailabilityPanel({onFresh}:{onFresh:()=>void}) {
  const [data,setData]=useState<AvailabilityResponse|null>(null);
  const [form,setForm]=useState<BusyTimeInput>(emptyBusyForm);
  const [selectedDay,setSelectedDay]=useState(localToday);
  const [month,setMonth]=useState(()=>{const date=new Date();return new Date(date.getFullYear(),date.getMonth(),1);});
  const [calendarMode,setCalendarMode]=useState<"calendar"|"list">("calendar");
  const [editingId,setEditingId]=useState("");
  const [showForm,setShowForm]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [status,setStatus]=useState("");
  useEffect(()=>{
    let active=true;
    fetchAvailability().then(value=>{if(active){setData(value);setError("");}})
      .catch(()=>{if(active)setError("Could not load your busy times. Try again.");});
    return ()=>{active=false;};
  },[refresh]);
  function resetForm() {
    setForm({...emptyBusyForm(),day:selectedDay});
    setEditingId("");
    setShowForm(false);
  }
  async function submit(event:FormEvent) {
    event.preventDefault();
    setBusy(true);setError("");setStatus("");
    try {
      await saveBusyTime(form,editingId || undefined);
      resetForm();
      if(form.kind==="once" && form.day){setSelectedDay(form.day);const savedDate=new Date(form.day+"T12:00:00");setMonth(new Date(savedDate.getFullYear(),savedDate.getMonth(),1));}
      onFresh();
      setStatus(editingId?"Busy time updated.":"Busy time added.");
      setRefresh(n=>n+1);
    } catch {
      setError("Could not save this busy time. Check the date, timezone, and 15-minute time increments.");
    } finally {setBusy(false);}
  }
  async function remove(item:BusyTime) {
    setBusy(true);setError("");setStatus("");
    try {
      await deleteBusyTime(item.id);
      if(editingId===item.id)resetForm();
      onFresh();
      setStatus("Busy time removed.");
      setRefresh(n=>n+1);
    } catch {setError("Could not remove this busy time. Refresh and try again.");}
    finally {setBusy(false);}
  }
  async function confirmCurrent() {
    setBusy(true);setError("");setStatus("");
    try {
      await confirmAvailability();
      onFresh();
      setStatus("Your availability is confirmed for the next 7 days.");
      setRefresh(n=>n+1);
    } catch {setError("Could not confirm availability. Try again.");}
    finally {setBusy(false);}
  }
  function edit(item:BusyTime) {
    setEditingId(item.id);
    setShowForm(true);
    setForm({
      kind:item.kind,
      day:item.day,
      weekday:item.weekday,
      startTime:item.startTime,
      endTime:item.endTime,
      timezone:item.timezone,
      label:item.label,
    });
    setStatus("");
  }
  const monthLabel=month.toLocaleDateString(undefined,{month:"long",year:"numeric"});
  const calendarStart=new Date(month.getFullYear(),month.getMonth(),1);
  const firstDay=(calendarStart.getDay()+6)%7;
  const calendarDays=Array.from({length:42},(_,index)=>new Date(month.getFullYear(),month.getMonth(),index-firstDay+1));
  const selectedDate=new Date(selectedDay+"T12:00:00");
  const selectedItems=(data?.items??[]).filter(item=>item.kind==="once"
    ? item.day===selectedDay
    : item.weekday===((selectedDate.getDay()+6)%7));
  return <section className="availability-panel">
    {data?.needsUpdate&&<div className="availability-reminder" role="status">
      <div><b>Availability needs confirmation</b><p>Confirm that your schedule is current, or add busy times that should block interviews.</p></div>
      <button className="paper-button" disabled={busy} onClick={()=>void confirmCurrent()}>Confirm current availability</button>
    </div>}
    {error&&<p className="form-error" role="alert">{error}</p>}
    {status&&<p className="availability-result" role="status">{status}</p>}
    <button className="ro-mobile-editor ro-link" onClick={()=>{
      if(showForm)resetForm();
      else {setForm({...emptyBusyForm(),day:selectedDay});setShowForm(true);}
    }}>{showForm?"Back to calendar":"Add busy time"} <ArrowRight size={15}/></button>
    <div className="availability-columns" data-editor={showForm}>
      <form className="desk-panel desk-form availability-form" onSubmit={submit}>
        <div className="availability-panel-heading"><span className="availability-icon"><BriefcaseBusiness size={19}/></span><div><h2>Availability settings</h2><p>Block time for one date or set a weekly schedule.</p></div></div>
        <h3>{editingId?"Edit busy time":"Add busy time"}</h3>
        <label className="field-label">Repeats
          <select value={form.kind} onChange={e=>setForm(v=>({
            ...v,kind:e.target.value as BusyTimeInput["kind"],
            day:e.target.value==="once"?(v.day||localToday()):null,
            weekday:e.target.value==="weekly"?(v.weekday??0):null,
          }))}>
            <option value="once">One-time date</option><option value="weekly">Every week</option>
          </select>
        </label>
        {form.kind==="once" ? <label className="field-label">Date
          <input required type="date" value={form.day??""} onChange={e=>setForm(v=>({...v,day:e.target.value,weekday:null}))}/>
        </label> : <label className="field-label">Weekday
          <select value={form.weekday??0} onChange={e=>setForm(v=>({...v,weekday:Number(e.target.value),day:null}))}>
            {weekdays.map((day,index)=><option key={day} value={index}>{day}</option>)}
          </select>
        </label>}
        <div className="availability-time-fields">
          <label className="field-label">Starts
            <input required type="time" step={900} value={form.startTime} onChange={e=>setForm(v=>({...v,startTime:e.target.value}))}/>
          </label>
          <label className="field-label">Ends
            <input required type="time" step={900} value={form.endTime} onChange={e=>setForm(v=>({...v,endTime:e.target.value}))}/>
          </label>
        </div>
        <label className="field-label">Label
          <input required maxLength={120} value={form.label} onChange={e=>setForm(v=>({...v,label:e.target.value}))}/>
        </label>
        <label className="field-label">Timezone
          <input required maxLength={64} value={form.timezone} onChange={e=>setForm(v=>({...v,timezone:e.target.value}))}/>
        </label>
        <div className="recruiter-actions">
          {editingId&&<button type="button" className="paper-button" disabled={busy} onClick={resetForm}>Cancel edit</button>}
          <button className="ink-button" disabled={busy}>{busy?"Saving…":editingId?"Update busy time":"Save busy time"}</button>
        </div>
      </form>
      <section className="desk-panel availability-calendar">
        <header className="availability-calendar-header">
          <div className="availability-panel-heading"><span className="availability-icon"><CalendarDays size={19}/></span><div><h2>Availability calendar</h2></div></div>
          <div className="availability-view-toggle">
            <button className="paper-button availability-view-button" type="button" aria-pressed={calendarMode==="calendar"} onClick={()=>setCalendarMode("calendar")}><CalendarDays size={15}/> Calendar view</button>
            <button className="paper-button availability-view-button" type="button" aria-pressed={calendarMode==="list"} onClick={()=>setCalendarMode("list")}><FileText size={15}/> List view</button>
          </div>
        </header>
        {calendarMode==="calendar" && <div className="availability-calendar-content">
          <div className="availability-month">
            <div className="ro-month-tools"><button type="button" className="ro-link" onClick={()=>{const today=localToday();setMonth(new Date());setSelectedDay(today);if(!editingId)setForm(v=>({...v,kind:"once",day:today,weekday:null}));}}>Today</button></div>
            <div className="availability-month-heading"><button type="button" aria-label="Previous month" onClick={()=>setMonth(value=>new Date(value.getFullYear(),value.getMonth()-1,1))}><ArrowLeft size={17}/></button><h3>{monthLabel}</h3><button type="button" aria-label="Next month" onClick={()=>setMonth(value=>new Date(value.getFullYear(),value.getMonth()+1,1))}><ArrowRight size={17}/></button></div>
            <div className="availability-day-grid" aria-label={monthLabel}>
              {["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(day=><span className="availability-weekday" key={day}>{day}</span>)}
              {calendarDays.map(date=>{
                const day=calendarDate(date);
                const recurring=(date.getDay()+6)%7;
                const hasBusyTime=(data?.items??[]).some(item=>item.kind==="once"?item.day===day:item.weekday===recurring);
                return <button type="button" key={day} aria-label={date.toLocaleDateString(undefined,{weekday:"long",month:"long",day:"numeric"})} aria-pressed={selectedDay===day} aria-current={day===localToday()?"date":undefined} className={`availability-day${date.getMonth()!==month.getMonth()?" outside-month":""}`} onClick={()=>{setSelectedDay(day);if(!editingId)setForm(value=>({...value,kind:"once",day,weekday:null}));}}>
                  {date.getDate()}{hasBusyTime&&<i aria-hidden="true"/>}
                </button>;
              })}
            </div>
          </div>
          <div className="availability-day-details">
            <h3>Busy times — {selectedDate.toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"})}</h3>
            {error&&!data&&<button className="paper-button" onClick={()=>setRefresh(n=>n+1)}>Retry</button>}
            {selectedItems.length ? selectedItems.map(item=><article className="availability-slot" key={item.id}>
              <span className="availability-slot-clock"><Clock3 size={17}/></span><div><b>{displayTime(item.startTime)} – {displayTime(item.endTime)}</b><small>{item.label}{item.kind==="weekly"?" · weekly":""}</small></div>
              <span className="availability-slot-check" aria-label="Busy time"><Check size={15}/></span>
              <div className="availability-item-actions"><button type="button" className="paper-button" disabled={busy} onClick={()=>edit(item)}>Edit</button><button type="button" className="paper-button" disabled={busy} onClick={()=>void remove(item)}>Remove</button></div>
            </article>):<p className="availability-empty">{data?"No busy times on this day.":"Loading availability…"}</p>}
            <div className="availability-notice"><Bell size={17}/><span>Changes are reflected immediately when planning interviews.</span></div>
          </div>
        </div>}
        {calendarMode==="list" && <div className="availability-list-view">
          {error&&!data&&<button className="paper-button" onClick={()=>setRefresh(n=>n+1)}>Retry</button>}
          {data?.items.length ? data.items.map(item=><article key={item.id}>
            <div><b>{item.label}</b><p>{item.kind==="once"&&item.day?new Date(item.day+"T12:00:00").toLocaleDateString():weekdays[item.weekday??0]+" · weekly"}</p><small>{displayTime(item.startTime)}–{displayTime(item.endTime)} · {item.timezone}</small></div>
            <div className="availability-item-actions"><button type="button" className="paper-button" disabled={busy} onClick={()=>edit(item)}>Edit</button><button type="button" className="paper-button" disabled={busy} onClick={()=>void remove(item)}>Remove</button></div>
          </article>):<p>{data?"No busy times entered.":"Loading availability…"}</p>}
        </div>}
      </section>
    </div>
  </section>;
}

type View = "overview"|"assignments"|"availability"|"questions";
function readView(query:URLSearchParams):View {
  const target=query.get("view");
  return target==="availability" || target==="assignments" || target==="questions" ? target : "overview";
}

export function RecruiterWorkspace({onLogout}:{onLogout:()=>void}) {
  const [jobs,setJobs]=useState<AssignedRole[]|null>(null);
  const [search,setSearch]=useState("");
  // Keep the default candidate stable while the live interview controls update.
  const [selectionTime,setSelectionTime]=useState(Date.now);
  const params = new URLSearchParams(window.location.search);
  const [jobId,setJobId]=useState(params.get("job") ?? ""), [candidateId,setCandidateId]=useState(params.get("applicant") ?? ""), [stage,setStage]=useState(params.get("stage") ?? "");
  const [screeningScorecardCandidate,setScreeningScorecardCandidate]=useState<Applicant|null>(null);
  const [view,setView]=useState<View>(()=>readView(params));
  const navView=view==="questions" ? "assignments" : view;
  useEffect(()=>{
    function restore(){
      const query=new URLSearchParams(window.location.search);
      setSelectionTime(Date.now());
      setView(readView(query));setJobId(query.get("job") ?? "");setCandidateId(query.get("applicant") ?? "");setStage(query.get("stage") ?? "");setSearch(window.history.state?.assignmentSearch ?? "");setScreeningScorecardCandidate(null);
    }
    window.addEventListener("popstate",restore);
    return ()=>window.removeEventListener("popstate",restore);
  },[]);
  function navigate(target:View,roleId=jobId,personId=candidateId,type=stage){
    const next=new URL(window.location.href);
    next.searchParams.set("view",target);
    for(const [key,val] of [["job",roleId],["applicant",personId],["stage",type]]){
      if(val)next.searchParams.set(key,val);else next.searchParams.delete(key);
    }
    if(target==="questions"){
      // Keep the implicit first selection and any roster filter on browser Back.
      const previous = new URL(next);
      previous.searchParams.set("view","assignments");
      window.history.replaceState({assignmentSearch:search},"",previous);
    }
    if(next.href!==window.location.href)window.history.pushState(target==="questions"?{fromAssignments:true}:null,"",next);
    setView(target);setJobId(roleId);setCandidateId(personId);setStage(type);setScreeningScorecardCandidate(null);
    if(target!==view)window.scrollTo(0,0);
  }
  const [drafts]=useState(()=>new Map<string,FeedbackDraft>());
  const [availabilityNeedsUpdate,setAvailabilityNeedsUpdate]=useState(false);
  const [availabilityError,setAvailabilityError]=useState(false);
  const [availabilityRetry,setAvailabilityRetry]=useState(0);
  const [attempt,reload]=useState(0), [error,setError]=useState(false);
  useEffect(()=>{
    let active=true;
    assignedRoles().then(data=>{if(active){setJobs(data);setSelectionTime(Date.now());setError(false);}}).catch(()=>{if(active){setJobs(null);setError(true);}});
    return ()=>{active=false;};
  },[attempt]);
  useEffect(()=>{
    let active=true;
    fetchAvailability().then(value=>{
      if(active){setAvailabilityNeedsUpdate(value.needsUpdate);setAvailabilityError(false);}
    }).catch(()=>{if(active)setAvailabilityError(true);});
    return ()=>{active=false;};
  },[availabilityRetry]);
  useEffect(()=>{
    const refreshAssignments = () => {if(document.visibilityState==="visible")reload(n=>n+1);};
    window.addEventListener("focus",refreshAssignments);
    document.addEventListener("visibilitychange",refreshAssignments);
    return ()=>{
      window.removeEventListener("focus",refreshAssignments);
      document.removeEventListener("visibilitychange",refreshAssignments);
    };
  },[]);
  const query = view==="questions" ? "" : search.trim().toLowerCase();
  const matchesRole = (role:AssignedRole) => [role.title,role.department,role.location].some(v=>v?.toLowerCase().includes(query));
  const matchingJobs = (jobs ?? []).filter(role=>matchesRole(role) || role.candidates.some(c=>c.name.toLowerCase().includes(query)));
  const next = nextSession(matchingJobs, selectionTime, query);
  const job = matchingJobs.find(j=>j.id===jobId) ?? next?.role ?? matchingJobs[0];
  const candidatesForJob = job?.candidates.filter(c=>matchesRole(job) || c.name.toLowerCase().includes(query)) ?? [];
  const person = candidatesForJob.find(c=>c.id===candidateId) ??
    candidatesForJob.find(c=>c.id===next?.candidate.id) ?? candidatesForJob[0];
  const owner = job?.assignments.find(r=>r.type===(stage || (next?.candidate.id===person?.id ? next?.slot.type : ""))) ?? job?.assignments[0];
  const selectedScorecardId = screeningScorecardCandidate?.id;
  const modalCandidate = jobs?.flatMap(role=>role.candidates).find(candidate=>candidate.id===selectedScorecardId) ?? screeningScorecardCandidate;
  useEffect(()=>{
    if (!selectedScorecardId || modalCandidate?.screeningScorecard?.status!=="evaluating") return;
    let active=true;
    let timer:number;
    async function refreshScorecard(){
      try {
        if (document.hidden || (await assignedEvaluation(selectedScorecardId!)).status === "evaluating") {
          if (active) timer = window.setTimeout(refreshScorecard, document.hidden ? 10000 : 2500);
          return;
        }
        if (!active) return;
        const updated=await assignedRoles();
        if(!active)return;
        setJobs(updated);
        const current=updated.flatMap(role=>role.candidates).find(candidate=>candidate.id===selectedScorecardId);
        if(current?.screeningScorecard?.status==="evaluating") timer=window.setTimeout(refreshScorecard,2500);
      } catch {
        if(active) timer=window.setTimeout(refreshScorecard,5000);
      }
    }
    timer=window.setTimeout(refreshScorecard,2500);
    return ()=>{active=false;window.clearTimeout(timer);};
  },[modalCandidate?.screeningScorecard?.status,selectedScorecardId]);

  function openAssignment(roleId="", personId="", interviewStage="") {
    setSearch(""); navigate("assignments",roleId,personId,interviewStage);
  }
  const recruiterName=jobs?.flatMap(role=>role.assignments)[0]?.name;
  const initials=(name:string)=>name.trim().split(/\s+/).slice(0,2).map(word=>word[0]).join("").toUpperCase();
  return <main className="portal-canvas recruiter-desk">
    <a className="ro-skip" href="#recruiter-main">Skip to workspace</a>
    <header className="recruiter-header">
      <span className="portal-brand"><DeskMark/> HireFlow</span>
      <small className="ro-sidebar-label">Workspace</small>
      <nav className="recruiter-nav" aria-label="Recruiter workspace">
        {([{id:"overview",label:"Overview",Icon:LayoutDashboard},{id:"assignments",label:"Assignments",Icon:BriefcaseBusiness},{id:"availability",label:"My availability",Icon:CalendarDays}] as const)
          .map(({id,label,Icon})=><button key={id} aria-current={navView===id?"page":undefined} aria-pressed={navView===id} onClick={()=>{
            if(id==="assignments") setSelectionTime(Date.now());
            navigate(id);
          }}><Icon size={16}/>{label}</button>)}
      </nav>
      <div className="ro-account"><span aria-hidden="true">{recruiterName?initials(recruiterName):<UserRound size={16}/>}</span><div><b>{recruiterName || "Recruiter"}</b><small>Recruiter account</small></div></div>
      <button className="ro-signout" onClick={onLogout}><LogOut size={16}/>Sign out</button>
    </header>
    <div className={view==="questions"?"ro-content iq-workspace":view==="assignments"?"ro-content ad-workspace":"ro-content"} id="recruiter-main" tabIndex={-1}>
      {view==="questions" ? <button className="ro-link iq-back" onClick={()=>{
        if(window.history.state?.fromAssignments) window.history.back();
        else navigate("assignments");
      }}><ArrowLeft size={16}/>Back to assignments</button> : <div className="recruiter-heading-row">
        <div><p className="ro-dateline"><PanelLeft size={14}/> Recruiter workspace</p>
          <h1>{view==="overview"?"Overview":view==="assignments"?"Assignments":"My availability"}</h1></div>
        {view==="assignments" && <label className="recruiter-search">
          <Search size={17}/><input type="search" aria-label="Search candidates, roles or locations" placeholder="Search candidates, roles or locations" value={search} onChange={e=>setSearch(e.target.value)}/>
        </label>}
        {view!=="assignments" && <span className="ro-today"><CalendarDays size={15}/>{new Date().toLocaleDateString(undefined,{weekday:"short",month:"short",day:"numeric"})}</span>}
      </div>}
      {availabilityError && <p className="recruiter-inline-error" role="alert">Could not check availability. <button className="ro-link" onClick={()=>setAvailabilityRetry(n=>n+1)}>Retry</button></p>}
      {availabilityNeedsUpdate && view==="overview" && <aside className="ro-reminder">
        <Clock3 size={17}/><span>Availability is due for confirmation.</span><button className="ro-link" onClick={()=>navigate("availability")}>Review schedule <ArrowRight size={14}/></button>
      </aside>}
      {view==="availability" ? <AvailabilityPanel onFresh={()=>setAvailabilityNeedsUpdate(false)}/> :
        error ? <p className="ro-empty" role="alert">Could not load jobs and candidates. <button className="ro-link" onClick={()=>reload(n=>n+1)}>Try again</button></p> :
        !jobs ? <p className="ro-empty" role="status">Loading workspace…</p> :
        view==="overview" ? <RecruiterOverview jobs={jobs} openAssignment={openAssignment}/> :
        view==="questions" ? (job?.id===jobId && person?.id===candidateId && owner?.type===stage ?
          <RecruiterQuestions key={person.id+"|"+stage} candidateId={person.id} candidateName={person.name}
            jobTitle={job.title} stage={owner.type}/> :
          <p className="ro-empty" role="alert">This candidate or interview stage is no longer assigned to you.</p>) :
        <section id="recruiter-assignments" className="recruiter-assignment-section">
          {!job && query ? <p className="recruiter-empty-state">No candidates or jobs match “{search}”. <button className="ro-link" onClick={()=>setSearch("")}>Clear search</button></p> : !job ? <p className="recruiter-empty-state">No roles are available.</p> : <>
            <AssignmentDesk jobs={matchingJobs} job={job} people={candidatesForJob} person={person}
              stage={owner?.type ?? ""} query={query} onSelect={(j,c,t)=>navigate("assignments",j,c,t)}
              onQuestions={()=>person && owner && navigate("questions",job.id,person.id,owner.type)}
              onScreening={()=>person && setScreeningScorecardCandidate(person)}>
              {person && owner && <Feedback drafts={drafts} key={person.id+owner.type} person={person} stage={owner.type} onSaved={()=>reload(n=>n+1)}/>}
            </AssignmentDesk>
          </>}
        </section>}
    </div>
    {modalCandidate?.screeningScorecard && (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) setScreeningScorecardCandidate(null);
        }}
      >
        <DialogContent className="file-dialog screening-scorecard-dialog">
          <DialogTitle className="sr-only">Candidate screening scorecard</DialogTitle>
          <DialogDescription className="sr-only">
            {modalCandidate.name} · {modalCandidate.screeningScorecard.jobTitle}
          </DialogDescription>
          <ScreeningScorecard
            status={modalCandidate.screeningScorecard.status}
            scorecard={modalCandidate.screeningScorecard.scorecard}
            analysis={modalCandidate.screeningScorecard.analysis}
            evaluationError={modalCandidate.screeningScorecard.evaluationError}
            proctorSignals={modalCandidate.screeningScorecard.proctorSignals}
            candidateName={modalCandidate.name}
            jobTitle={modalCandidate.screeningScorecard.jobTitle}
            completedAt={modalCandidate.screeningScorecard.completedAt}
            variant="hr"
          />
        </DialogContent>
      </Dialog>
    )}
  </main>;
}
