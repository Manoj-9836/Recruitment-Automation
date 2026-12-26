import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "react-toastify";
import type { InterviewMeeting } from "@/types/recruitment";
import { recruiterRooms } from "@/lib/api";
import PortalInterviewRoom from "../common/PortalInterviewRoom";

export function HostRoomButton({meeting}:{meeting:InterviewMeeting}) {
  const [open,setOpen]=useState(false);
  if (["completed","cancelled"].includes(meeting.meetingStatus ?? "")) return null;
  if (meeting.zoomJoinUrl) return <a className="paper-button" href={meeting.zoomJoinUrl} target="_blank" rel="noreferrer">Join Zoom · {meeting.title}</a>;
  return <><button className="paper-button" onClick={()=>setOpen(true)}>Host interview · {meeting.title}</button>
    {open && createPortal(<PortalInterviewRoom meeting={meeting} participantType="hr" talkingPoints={[]}
      onClose={()=>setOpen(false)} onFullscreenWarning={()=>toast.info("Fullscreen was exited.")}/>,document.body)}</>;
}

export function RecruiterRoomButtons({candidateId}:{candidateId:string}) {
  const [rooms,setRooms]=useState<InterviewMeeting[]>([]);
  const [error,setError]=useState(false);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{let active=true;
    recruiterRooms(candidateId).then(items=>{if(active){setRooms(items);setError(false);}}).catch(()=>{if(active){setRooms([]);setError(true);}});
    return ()=>{active=false;};
  },[candidateId,attempt]);
  return <>{error && <button className="paper-button" onClick={()=>setAttempt(a=>a+1)}>Retry loading rooms</button>}
    {rooms.filter(room=>!room.sessionKey && (!room.id.startsWith("loop-") || !room.zoomJoinUrl)).map(room=><HostRoomButton key={room.id} meeting={room}/>)}</>;
}
