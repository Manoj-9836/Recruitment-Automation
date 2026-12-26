import policy from "@/data/interviewPolicy.json";
import { gridCells, sessionCells } from "@/data/interviewLoops";
import { useRef, useState } from "react";
import { Check, Link2Off, RefreshCw, CalendarCheck, CalendarSearch, LoaderCircle, CalendarDays, ChevronLeft, ChevronRight, WandSparkles } from "lucide-react";
import { toast } from "react-toastify";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import DeskPager from "@/components/common/DeskPager";
import CandidatePortrait from "@/components/common/CandidatePortrait";
import { useCompactDesk, useDeskPage } from "@/hooks/use-desk-page";
import { mondayOf, type Dossier } from "@/data/hiringDesk";
import { members, panelPortraits, timeLabel, dateLabel, occupied, clash, resolveConflicts, type BookingProgress, type PlanChange, type LoopData, type Loop, type Slot } from "@/data/interviewLoops";
import type { InterviewMeeting } from "@/types/recruitment";
import InterviewCalendar from "./InterviewCalendar";
import "./interview-planner.css";

type Props = {people:Dossier[]; plans:LoopData; onPlan:PlanChange; planError:boolean;
  meetings:InterviewMeeting[]; onSelectMeeting:()=>void; onCalendarSelect:()=>void; search:string; error:boolean; onRetry:()=>void};

const stages = [
  ["availability", "Checking availability"],
  ["zoom", "Creating Zoom meetings"],
  ["calendar", "Adding events to Google Calendar"],
  ["email", "Sending interview emails"],
] as const;

function BookingDialog({progress,name}:{progress:BookingProgress;name:string}) {
  const active=stages.findIndex(([key])=>key===progress.stage);
  return <Dialog open>
    <DialogContent className="booking-dialog" showCloseButton={false}>
      <DialogTitle>Scheduling interviews</DialogTitle>
      <DialogDescription>{name}</DialogDescription>
      <div role="status" aria-live="polite">
        {active<0 ? <p><LoaderCircle className="motion-safe:animate-spin"/>Saving the booking draft…</p> :
          stages.map(([key,text],index)=><p key={key} data-step={index===active?"current":index<active?"done":"pending"}>
            {index===active ? <LoaderCircle className="motion-safe:animate-spin"/> :
              index<active ? <Check/> : <span>{index+1}</span>}
            {text}
            {index===active && progress.total>1 && <b>{progress.current} / {progress.total}</b>}
          </p>)}
      </div>
    </DialogContent>
  </Dialog>;
}

function status(loop:Loop, data:LoopData) {
  if(loop.booked) return new Date(loop.day+"T23:59:59+05:30")<new Date()?"Loop done":"Booked";
  if(loop.operation) return "Check providers";
  if(loop.pendingCancellations?.length) return "Cancellation pending";
  if(loop.savedZoomIds?.length) return "Booking paused";
  const hosts=members(loop);
  if(data.adminMissing?.length) return "Admin setup";
  if(loop.sessions.some(s=>hosts[s.row]?.missingConnections?.length)) return "Setup needed";
  const blocks=occupied(loop,data);
  const count=loop.sessions.filter((s,i)=>clash(s,i,loop.sessions,blocks)).length;
  return count ? count+" conflict"+(count===1?"":"s") : "To plan";
}
function stamp(label:string) {
  return "loop-stamp "+(label.includes("conflict")||label==="Setup needed"||label==="Admin setup"||label==="Booking paused"||label==="Cancellation pending"?"warn":label==="Booked"?"booked":"");
}

export default function InterviewDesk(props:Props) {
  const { people,plans,onPlan,search,onSelectMeeting }=props;
  const [selected,setSelected]=useState("");
  const [calendar,setCalendar]=useState(false);
  const [editor,setEditor]=useState<{index:number;slot:Slot}|null>(null);
  const [booking,setBooking]=useState<BookingProgress|null>(null);
  const [saving,setSaving]=useState(false);
  const [checked,setChecked]=useState<Loop|null>(null);
  const [progress,setProgress]=useState("");
  const [lastChange,setLastChange]=useState<{before:Loop; saved:Loop; message:string}|null>(null);
  const lock=useRef(false);
  const [weekOffset,setWeekOffset]=useState(0);
  const term=search.trim().toLowerCase();
  const active=plans.items.flatMap(loop=>{
    const person=people.find(p=>p.id===loop.candidateId);
    return person && (loop.booked || loop.operation || loop.pendingCancellations?.length || ["Interview","Onsite"].includes(person.stage))?[{loop,person}]:[];
  });
  const filtered=active.filter(({loop,person})=>[person.name,person.role,...members(loop).map(h=>h.name)].join(" ").toLowerCase().includes(term));
  const compact=useCompactDesk();
  const page=useDeskPage(filtered,compact?5:7);
  const current=filtered.find(({loop})=>loop.candidateId===selected)??filtered[0];
  const loop=current?.loop;
  const person=current?.person;
  const hosts=loop ? members(loop) : [];
  const blocks=loop?occupied(loop,plans):[];
  const label=loop?status(loop,plans):"";
  const conflict=label.includes("conflict");
  const retained=loop?.savedZoomIds ?? [];
  const pending=loop?.pendingCancellations ?? [];
  const cancelling=pending.length>0;
  const paused=retained.length>0 || cancelling || !!loop?.operation;
  const blocked=label==="Setup needed" || label==="Admin setup" || (!loop?.booked && !!plans.adminMissing?.length);
  const hasReadyHost=hosts.some(host=>!host.missingConnections?.length);
  const week=mondayOf(new Date(loop?loop.day+"T12:00:00":Date.now()));
  week.setDate(week.getDate()+weekOffset*7);
  const days=Array.from({length:5},(_,i)=>{const d=new Date(week);d.setDate(d.getDate()+i);return d;});
  const counts=days.map(d=>active.filter(({loop:l})=>new Date(l.day+"T12:00:00").toDateString()===d.toDateString()).reduce((sum,{loop:l})=>sum+l.sessions.length,0));

  async function change(before:Loop, sessions:Slot[], booked:boolean, message:string, undo=true, suggest=false) {
    if(lock.current)return;
    lock.current=true;setSaving(true);
    setSelected(before.candidateId);
    setProgress(suggest ? "Checking calendars…" : booked ? "Booking meetings…" : before.confirmCancellation ? "Cancelling meetings…" : "Saving…");
    try{
      if(booked) setBooking({stage:"availability",current:1,total:1});
      const saved=await onPlan({...before,sessions,booked,suggest},setBooking);
      setEditor(null);
      setChecked(suggest ? saved : null);
      setLastChange(undo ? {before,saved,message} : null);
      if(saved.calendarCopyFailures) toast.warning("Some optional calendar copies could not be synced.");
      if(saved.pendingCancellations?.length) {
        toast.warning("Finish the remaining cancellations before rebooking.", {toastId:"cancel-"+saved.candidateId});
      } else if(saved.notificationFailures?.length) {
        toast.warning(`Interview loop saved, but email could not be sent to ${saved.notificationFailures.join(", ")}.`);
      } else if(!undo) {
        toast.dismiss("cancel-"+saved.candidateId);
        toast.success(message);
      }
    } catch(e){
      setChecked(null);
      const reason=(e as {response?:{data?:{detail?:string}}}).response?.data?.detail;
      toast.error(typeof reason==="string"?reason:e instanceof Error?e.message:"Could not save the interview plan. Please try again.");
    } finally {lock.current=false;setSaving(false);setBooking(null);}
  }
  function move(index:number,slot:Slot) {
    if(!loop||paused||loop.booked||!loop.sessions[index]||!hosts[slot.row]||hosts[slot.row].missingConnections?.length)return;
    void change(loop,loop.sessions.map((s,i)=>i===index?slot:s),false,"Session moved.");
  }
  if(calendar) return <><button className="back-link" onClick={()=>{setCalendar(false);onSelectMeeting();}}><ChevronLeft size={14}/> Onsite loops</button><InterviewCalendar {...props} initialDay={loop?.day} onSelectMeeting={props.onCalendarSelect}/></>;
  if(props.planError) return <div className="desk-panel desk-empty" role="alert">Interview plans could not be loaded. <button className="paper-button" onClick={props.onRetry}>Retry</button></div>;
  return <div className="loop-desk">
    {booking && <BookingDialog progress={booking} name={person?.name??""}/>}
    <section className="desk-panel loop-planner">
      {loop && person ? <>
        <header className="loop-header">
          <CandidatePortrait name={person.name} gender={person.gender}/>
          <div className="loop-identity"><h2>{person.name}</h2><p>{person.role} · {dateLabel(loop.day)} · {loop.sessions.length} sessions, {loop.sessions.length * policy.sessionMinutes} min</p></div>
          <div className="loop-actions">
            {saving ? <span className="loop-progress" role="status"><LoaderCircle size={14} className="motion-safe:animate-spin"/>{progress}</span> : <span className={stamp(label)}>{!blocked && checked?.candidateId===loop.candidateId && checked.version===loop.version ? "Calendars checked" : label}</span>}
            {!loop.booked && !paused && <button className="paper-button" disabled={saving||blocked} onClick={()=>void change(loop,loop.sessions,false,"Available times found. Review the timeline before booking.",false,true)}>
              <CalendarSearch size={14}/>Check availability</button>}
            {conflict && !loop.booked && <button className="paper-button" disabled={saving} onClick={()=>{
              const fixed=resolveConflicts(loop.sessions,blocks,hosts);
              if(fixed) void change(loop,fixed,false,"Scheduling conflicts fixed.");
              else toast.info("No available combination on this day.");
            }}><WandSparkles size={14}/> Fix conflicts</button>}
            {loop.operation ? <button className="ink-button" disabled={saving} onClick={()=>props.onRetry()}>
              <RefreshCw size={14}/>Refresh progress</button> : cancelling ? <button className="ink-button" disabled={saving} onClick={()=>
              void change({...loop,confirmCancellation:true},loop.sessions,false,"Cancellation complete.",false)}>
              <RefreshCw size={14}/>Retry cancellation</button> :
            <button className="ink-button" disabled={saving||blocked||(!loop.booked&&conflict)||label==="Loop done"} onClick={()=>{
              if(loop.booked && !window.confirm("Cancel the Zoom meetings and remove the calendar events? Previously emailed links will stop working."))return;
              void change({...loop,confirmCancellation:loop.booked},loop.sessions,!loop.booked,loop.booked?"Booking reopened.":"Loop booked for "+person.name+".",false);
            }}>
              <CalendarCheck size={14}/>{loop.booked?"Reopen loop":paused?"Retry booking":"Book & notify"}</button>}
          </div>
        </header>
        {loop.operation && <div className="loop-retained" role="status">
          <div><strong>Session {loop.operation.session} is awaiting confirmation from {loop.operation.provider==="zoom"?"Zoom":"Google Calendar"}.</strong>
            <p>Refresh progress first. If interrupted for five minutes, verify the session in both accounts.
              {loop.operation.action==="booking"?" Remove any partial calendar events and any extra Zoom meeting created for this session. Keep saved meetings.":" Recovery restores the outstanding cancellation list."}</p>
            {!!retained.length && <small>Saved Zoom IDs {retained.join(", ")}</small>}
          </div>
          <button className="paper-button" disabled={saving} onClick={()=>{
            if(window.confirm("Have you verified both provider accounts and resolved any partial writes? This keeps all recorded Zoom meetings."))
              void change({...loop,confirmRecovery:true},loop.sessions,false,"Draft recovered.",false);
          }}>Recover after verification</button>
        </div>}
        {!loop.operation && cancelling && <div className="loop-retained" role="alert">
          <div><strong>Loop unpublished. Time slots are still reserved.</strong>
            {Array.from(new Set(pending.map(item=>item.reason))).map(reason=>
              <div key={reason}>
                <small>{pending.filter(item=>item.reason===reason).map(item=>
                  "Session "+item.session+" · "+(item.provider==="zoom"?"Zoom "+item.meetingId:"Google Calendar")).join(", ")}</small>
                {reason}
              </div>)}
          </div>
          <button className="paper-button" disabled={saving} onClick={()=>{
            if(window.confirm("Have you verified that all listed meetings and events are cancelled in the original accounts? This releases the time slots without contacting Zoom or Google."))
              void change({...loop,confirmManualCancellation:true},loop.sessions,false,"Manual cancellation confirmed.",false);
          }}>Confirm manual cancellation</button>
        </div>}
        {!loop.operation && retained.length>0 && <div className="loop-retained" role="status">
          <div><strong>{retained.length} Zoom {retained.length===1?"meeting":"meetings"} saved</strong>
            <span> No invitations sent. Retry to reuse saved meetings.</span>
            {loop.zoomIssue && <p>{loop.zoomIssue} Check the existing meeting in Zoom before retrying.</p>}
            <small>Meeting IDs · {retained.join(", ")}</small>
          </div>
          <button className="paper-button" disabled={saving} onClick={()=>{
            if(window.confirm("Detach these meetings from this draft? They will stay in Zoom. A new booking will create new meetings."))
              void change({...loop,detachZoom:true},loop.sessions,false,"Draft detached. The meetings are still in Zoom.",false);
          }}>Detach from draft</button>
        </div>}
        <div className="loop-availability">
          {loop.panel && !loop.booked && <button disabled={saving} onClick={()=>{setChecked(null);setLastChange(null);props.onRetry();}} title="Refresh connections" aria-label="Refresh connections"><RefreshCw size={12}/>Refresh connections</button>}
          {!loop.booked && !!plans.adminMissing?.length && <strong role="status">Connect {plans.adminMissing.join(" and ")} in admin Settings</strong>}
          <span>Working hours 09:00–17:30 · {loop.timezone}</span></div>
        <div className="loop-grid" style={{gridTemplateRows: `repeat(${hosts.length},minmax(36px,1fr))`,overflowY:"auto"}}>
          <div className="loop-lines" aria-hidden="true"><svg viewBox={`0 0 ${gridCells} ${hosts.length}`} preserveAspectRatio="none"><polyline points={loop.sessions.filter(slot=>!hosts[slot.row]?.missingConnections?.length).sort((a,b)=>a.start-b.start).map(s=>(s.start+sessionCells/2)+","+(s.row+.5)).join(" ")} /></svg></div>
          {hosts.map(({name,type:role,missingConnections},row)=>{
            const disabled=Boolean(missingConnections?.length);
            const missing=role==="Interview"?"Assign interviewers to this role":"Needs "+missingConnections?.join(" and ");
            return <div className="loop-lane" key={row} aria-disabled={disabled} title={disabled?name+" · "+missing:undefined}>
            <div className="loop-host"><CandidatePortrait name={name} gender={loop.panel ? undefined : panelPortraits[row]}/><div><b>{name}</b><small>{role}</small></div></div>
            <div className="loop-track" onDragOver={e=>{if(!loop.booked&&!disabled&&!paused)e.preventDefault();}} onDrop={e=>{
              e.preventDefault();if(disabled)return;const raw=e.dataTransfer.getData("application/x-hireflow-loop");
              if(!raw.startsWith(loop.candidateId+"|"))return;
              const rect=e.currentTarget.getBoundingClientRect();
              move(Number(raw.split("|").pop()),{row,start:Math.max(0,Math.min(policy.startCount-1,Math.round((e.clientX-rect.left)/rect.width*gridCells-sessionCells/2)))});
            }}>
              {disabled && <span className="loop-unlinked"><Link2Off size={13}/>{missing}</span>}
              {!disabled && blocks.filter(b=>b[0]===row).map(([,start,len,text],i)=><span key={i} className="loop-busy" style={{left:start/gridCells*100+"%",width:len/gridCells*100+"%"}} title={text}>{text}</span>)}
              {!disabled && loop.sessions.map((s,i)=>{if(s.row!==row)return null;
                const reason=clash(s,i,loop.sessions,blocks);
                return <button key={i} className={"loop-slot "+(reason?"conflict":loop.booked?"booked":"")} style={{left:s.start/gridCells*100+"%",width:sessionCells/gridCells*100+"%"}}
                  disabled={paused} draggable={!paused&&!loop.booked&&!saving} onDragStart={e=>e.dataTransfer.setData("application/x-hireflow-loop",loop.candidateId+"|"+i)}
                  aria-label={"Session "+(i+1)+", "+name+", "+timeLabel(s.start)+(reason?", conflict with "+reason:"")}
                  title={reason||name+" · "+timeLabel(s.start)} onClick={()=>setEditor({index:i,slot:{...s}})}>{timeLabel(s.start)}</button>;
              })}
            </div>
          </div>;})}
        </div>
        <div className="loop-axis">{[0,4,8,12,16,20,24,28,32].map(q=><span key={q} style={{left:q/gridCells*100+"%"}}>{timeLabel(q)}</span>)}</div>
        <section className="loop-summary" aria-label="Session timeline">
          <h3>{loop.booked ? "Confirmed timeline" : "Review timeline"}</h3>
          {loop.sessions.map((slot,index)=>({slot,index})).sort((a,b)=>a.slot.start-b.slot.start).map(({slot,index},order)=>{
            const host=hosts[slot.row];
            const meeting=props.meetings.find(m=>m.id===`loop-${loop.candidateId}-${loop.day}-${index}`);
            return <div key={index} className={!loop.booked && host?.missingConnections?.length?"needs-setup":undefined}>
              <span>{order+1}</span>
              <time>{timeLabel(slot.start)} – {timeLabel(slot.start+sessionCells)}</time>
              <b>{host?.name}</b>
              <small>{host?.type==="TR"?"Technical":host?.type}</small>
              {loop.booked && meeting?.zoomJoinUrl
                ? <a href={meeting.zoomJoinUrl} target="_blank" rel="noreferrer">Join Zoom</a>
                : <button disabled={saving||paused||(!loop.booked&&!hasReadyHost)} onClick={()=>setEditor({index,slot})}>{paused?"Paused":loop.booked?"View":host?.missingConnections?.length?"Reassign":"Edit"}</button>}
            </div>;
          })}
        </section>
        {lastChange?.saved.candidateId===loop.candidateId && lastChange.saved.version===loop.version
          ? <footer className="loop-feedback" role="status">{lastChange.message}<button className="paper-button" disabled={saving} onClick={()=>void change(loop,lastChange.before.sessions,lastChange.before.booked,"Change undone.",false)}>Undo</button></footer>
          : <footer className="loop-help">{cancelling ? "Retry cancels only the listed meetings and events. Confirm manually only after verifying each one is cancelled." : paused ? "Detach the saved meetings to edit the schedule. Detaching keeps the meetings in Zoom." : hosts[0]?.type==="Interview" ? "Assign an HR or technical recruiter in Jobs to start scheduling." : blocked ? "Connect the missing admin accounts in Settings, then refresh connections." : loop.booked ? "Reopening cancels these Zoom meetings and calendar events." : "Booking rechecks availability and emails the candidate, scheduled interviewers and you."}</footer>}
      </>:<p className="desk-empty">{term?"No matching interviews.":"Candidates in Interview or Onsite receive a plan here."}</p>}
    </section>
    <aside className="loop-sidebar">
      <section className="desk-panel loop-files"><header><h3>Onsite loops</h3><small>{filtered.length} {filtered.length===1?"candidate":"candidates"}</small></header>
        {page.rows.map(({loop:l,person:p})=>{const state=status(l,plans);return <button className="loop-person" key={p.id} aria-pressed={p.id===loop?.candidateId} onClick={()=>{setSelected(p.id);setEditor(null);setWeekOffset(0);onSelectMeeting();}}>
          <CandidatePortrait gender={p.gender} name={p.name}/><span><b>{p.name}</b><small>{p.role} · {dateLabel(l.day)}</small></span><em className={stamp(state)}>{state}</em></button>;})}
        <DeskPager {...page} label="interview candidates"/>
      </section>
      <section className="desk-panel loop-week"><header><h3>Week of {week.toLocaleDateString(undefined,{month:"short",day:"numeric"})}</h3><div>
        <button aria-label="Previous week" onClick={()=>setWeekOffset(v=>v-1)}><ChevronLeft size={15}/></button><button aria-label="Next week" onClick={()=>setWeekOffset(v=>v+1)}><ChevronRight size={15}/></button></div></header>
        <div className="loop-bars">{days.map((d,i)=><div key={i}><b>{counts[i]}</b><i style={{height:(5+27*counts[i]/Math.max(1,...counts))+"px"}}/><small>{d.toLocaleDateString(undefined,{weekday:"short"})}</small></div>)}</div>
        <button className="back-link" onClick={()=>setCalendar(true)}><CalendarDays size={13}/> Meeting calendar</button>
      </section>
    </aside>
    <Dialog open={Boolean(editor && loop)} onOpenChange={v=>{if(!v)setEditor(null);}}>
      <DialogContent className="file-dialog"><DialogTitle>Interview session</DialogTitle>
        {loop && editor && <><DialogDescription>{person?.name} · {dateLabel(loop.day)} · {policy.sessionMinutes} minutes · {loop.timezone}</DialogDescription>
          <div className="desk-form"><label className="field-label">Interviewer<select disabled={loop.booked} value={editor.slot.row} onChange={e=>setEditor({...editor,slot:{...editor.slot,row:Number(e.target.value)}})}>{hosts.map(({name,type,missingConnections},i)=><option key={i} value={i} disabled={!!missingConnections?.length}>{name} · {type}{missingConnections?.length?" · Needs "+missingConnections.join(" and "):""}</option>)}</select></label>
          <label className="field-label">Start time<select disabled={loop.booked} value={editor.slot.start} onChange={e=>setEditor({...editor,slot:{...editor.slot,start:Number(e.target.value)}})}>{Array.from({length:policy.startCount},(_,i)=><option key={i} value={i}>{timeLabel(i)}</option>)}</select></label>
          {!loop.booked && !!hosts[editor.slot.row]?.missingConnections?.length && <p className="loop-help">Assign an interviewer to this role in Jobs.</p>}
          {clash(editor.slot,editor.index,loop.sessions,blocks) && <span className="loop-stamp warn">Conflict · {clash(editor.slot,editor.index,loop.sessions,blocks)}</span>}
          {loop.booked?<button className="paper-button" onClick={()=>setEditor(null)}>Close session</button>:<button className="ink-button" disabled={saving||!!hosts[editor.slot.row]?.missingConnections?.length} onClick={()=>move(editor.index,editor.slot)}>Save session</button>}</div></>}
      </DialogContent>
    </Dialog>
  </div>;
}
