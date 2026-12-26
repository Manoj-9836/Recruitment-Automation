import { useEffect, useState } from "react";
import { CalendarDays, Video, Clock3, LockKeyhole } from "lucide-react";
import { fetchMyOnsitePlan } from "@/lib/api";
import { dateLabel, members, timeLabel, type Loop } from "@/data/interviewLoops";
import type { InterviewMeeting } from "@/types/recruitment";
import DeskPager from "./DeskPager";

export default function CandidateInterviews({candidateId,meetings,loading,error,onRetry,onEnter}:{
  candidateId:string; meetings:InterviewMeeting[];loading:boolean;error:boolean;onRetry:()=>void;onEnter:(meeting:InterviewMeeting)=>void;
}) {
  const [plan,setPlan]=useState<Loop|null>(null);
  const [loaded,setLoaded]=useState<{key:string;status:"ready"|"error"}>();
  const [attempt,setAttempt]=useState(0);
  const [chosen,setChosen]=useState("");
  const query=new URLSearchParams(window.location.search);
  const requested=query.get("application")===candidateId ? query.get("session") : null;
  const rooms=meetings.filter(m=>m.meetingStatus!=="cancelled");
  const booking=rooms.map(m=>m.sessionKey).filter(Boolean).join(",");
  const key=JSON.stringify([candidateId,attempt,booking]);
  const state=loaded?.key===key?loaded.status:"loading";
  const linked=rooms.find(m=>m.sessionKey===requested && requested);
  const current=rooms.find(m=>m.id===chosen) ?? linked ??
    rooms.find(m=>m.zoomAccess==="open") ?? rooms.find(m=>m.zoomAccess==="waiting") ??
    rooms.find(m=>m.meetingStatus!=="completed") ?? rooms[0];
  const showRoom=(index:number)=>setChosen(rooms[index]?.id??"");
  useEffect(()=>{
    let active=true;
    fetchMyOnsitePlan(candidateId).then(assigned=>{
      if(active){setPlan(assigned);setLoaded({key,status:"ready"});}
    }).catch(()=>{if(active)setLoaded({key,status:"error"});});
    return ()=>{active=false;};
  },[candidateId,key]);
  return <div className="cw-interviews">
    <section className="cw-panel cw-schedule">
      <header className="cw-panel-head"><h2>Interview schedule</h2>{state==="ready" && plan && <span className="cw-count">{plan.booked?"Booked":"Proposed"}</span>}</header>
      {state==="error" ? <p role="alert">Could not load your schedule. <button className="cw-link" onClick={()=>setAttempt(n=>n+1)}>Try again</button></p>
        : state==="loading" ? <p role="status">Loading schedule…</p>
        : plan ? <><div className="cw-day"><CalendarDays size={23}/><div><b>{dateLabel(plan.day)}</b><small>{plan.timezone}</small></div></div>
          <ol>{[...plan.sessions].sort((a,b)=>a.start-b.start).map((s,i)=>{
            const host=members(plan)[s.row];
            const room=rooms.find(m=>m.id==="loop-"+candidateId+"-"+plan.day+"-"+s.row);
            return <li key={i} data-selected={!!room && room===current}><time>{timeLabel(s.start)} – {timeLabel(s.start+3)}</time><span><b>{host?.name || "Interviewer to be confirmed"}</b><small>{host?.type==="TR"?"Technical interview":host?.type==="HR"?"HR interview":host?.type}</small></span>
              {room && <button className="cw-link" aria-pressed={room===current} aria-label={"View session "+(i+1)}
                onClick={()=>setChosen(room.id)}>{room.zoomAccess==="open"?"Ready":room===current?"Selected":"View"}</button>}
            </li>;
          })}</ol></> : <p className="mt-4">No onsite interviews are scheduled for this application.</p>}
    </section>
    <section className="cw-panel"><header className="cw-panel-head"><h2>Interview rooms</h2><Video size={19}/></header>
      {error ? <p role="alert">Could not load interview rooms. <button className="cw-link" onClick={onRetry}>Try again</button></p>
        : loading ? <p className="mt-4" role="status">Loading meetings…</p>
        : current ? <article key={current.id} className="cw-meeting">
          {requested && !linked && <p role="alert">This invitation has changed. Check the current schedule below.</p>}
          <b>{current.title}</b>
          <p>{new Date(current.startAt).toLocaleString(undefined,{timeZone:current.timezone})} · {current.timezone}</p>
          <div aria-live="polite">
            {current.meetingStatus==="completed" ? <span>Session ended</span> :
              current.zoomJoinUrl ? <>
                {current.zoomAccess==="open" && <p className="cw-open">Your interviewer has opened the room.</p>}
                <a className="cw-primary" target="_blank" rel="noreferrer" href={current.zoomJoinUrl}>Join Zoom meeting</a>
              </> : current.sessionKey || current.zoomAccess ? <div className="cw-wait" role="status">
                <span>{current.zoomAccess==="waiting"?<Clock3 size={19}/>:<LockKeyhole size={18}/>}</span>
                <div><strong>Waiting for interviewer</strong>
                  <p>Stay on this page. The Join Zoom button will appear automatically when your interviewer starts this session.</p></div>
              </div> : <button className="cw-primary" onClick={()=>onEnter(current)}>Enter interview room</button>}
          </div>
        </article> : <p className="mt-4">No interview rooms are scheduled.</p>}
      <DeskPager page={rooms.indexOf(current)} count={rooms.length} setPage={showRoom} label="meetings"/>
    </section>
  </div>;
}
