import policy from "./interviewPolicy.json";
export const sessionCells = policy.sessionMinutes / policy.stepMinutes;
export const gridCells = policy.startCount + sessionCells - 1;
const perHour = 60 / policy.stepMinutes;
import type { Dossier } from "./hiringDesk";

export const panel = [
  ["Ines Moradel", "Customer success director"], ["Lotte Wexmoor", "People lead"],
  ["Dario Kestavel", "Head of sales"], ["Saskia Thorvane", "Product manager"],
  ["Ada Brennick", "Talent lead"], ["Hugo Pellacroft", "Account executive"],
  ["Malik Ostrander", "Finance director"], ["Rhea Valdemoor", "Design director"],
] as const;
export type Slot = {row:number; start:number};
// Illustrations for the eight fixed panel roles in the reference planner.
export const panelPortraits = ["female","female","male","female","female","male","male","female"] as const;
export type Block = [number, number, number, string];
export type AvailabilityBlock = {day:string; resource:number; start:number; length:number; label:string};
export type PanelMember = {name:string; type:string; resource:number; missingConnections?:string[]};
export type BookingProgress = {stage:"availability"|"zoom"|"calendar"|"email"|"cleanup"; current:number; total:number};
export type PlanChange = (loop:Loop, onProgress?:(progress:BookingProgress)=>void)=>Promise<Loop>;
export const members = (loop:Loop):PanelMember[] => loop.panel ?? panel.map(([name,type],resource)=>({name,type,resource}));
export type Loop = {
  pendingCancellations?:{session:number;provider:"zoom"|"google-calendar";meetingId:string|null;reason:string}[];
  operation?:{action:"booking"|"cancelling";session:number;provider:string;timestamp:number}|null;
  confirmRecovery?:boolean;
  confirmManualCancellation?:boolean;
  savedZoomIds?:string[]; zoomIssue?:string|null; detachZoom?:boolean; confirmCancellation?:boolean;
  panel?:PanelMember[]; candidateId:string; day:string; timezone:string; booked:boolean; sessions:Slot[]; version:number; suggest?:boolean; calendarCopyFailures?:number; notificationFailures?:string[]};
export type LoopData = {adminMissing?:string[]; items:Loop[]; blocks:Block[]; availability?:AvailabilityBlock[]};

export const timeLabel = (q:number) => String(policy.startHour + Math.floor(q/perHour)).padStart(2,"0") + ":" + String((q%perHour)*policy.stepMinutes).padStart(2,"0");
export const dateLabel = (day:string) => new Date(day+"T12:00:00").toLocaleDateString(undefined,{weekday:"short",day:"numeric",month:"short"});
export function occupied(loop:Loop, data:LoopData):Block[] {
  const hosts = members(loop);
  const blocks = hosts.some(h=>h.resource<0) ? [] : [...data.blocks];
  for (const busy of data.availability ?? []) {
    if (busy.day !== loop.day) continue;
    hosts.forEach((host,row)=>{
      if(host.resource===busy.resource && !blocks.some(b=>b[0]===row&&b[1]===busy.start&&b[2]===busy.length&&b[3]===busy.label))
        blocks.push([row,busy.start,busy.length,busy.label]);
    });
  }
  for (const other of data.items.filter(l=>l.candidateId!==loop.candidateId && l.day===loop.day && (l.booked || l.operation || l.pendingCancellations?.length))) {
    const otherHosts = members(other);
    for (const session of other.sessions) {
      hosts.forEach((host,row)=>{
        if (host.resource===otherHosts[session.row]?.resource) blocks.push([row,session.start,sessionCells,other.booked?"Booked interview":"Cancellation pending"]);
      });
    }
  }
  return blocks;
}
export function clash(slot:Slot, index:number, sessions:Slot[], blocks:Block[]) {
  const overlap = (start:number,length:number)=>slot.start < start+length && start < slot.start+sessionCells;
  return blocks.find(([row,start,length])=>row===slot.row && overlap(start,length))?.[3]
    || (sessions.some((s,i)=>i!==index && overlap(s.start,sessionCells)) ? "Another candidate session" : "");
}
export function resolveConflicts(sessions:Slot[], blocks:Block[], hosts:PanelMember[]):Slot[] | null {
  const next=sessions.map(s=>({...s}));
  for(let i=0;i<next.length;i++){
    const slot=next[i];
    if(!clash(slot,i,next,blocks)) continue;
    const starts=Array.from({length:policy.startCount},(_,j)=>j).sort((a,b)=>Math.abs(a-slot.start)-Math.abs(b-slot.start));
    const rows=[slot.row,...hosts.map((_,j)=>j).filter(j=>j!==slot.row && !hosts[j].missingConnections?.length && hosts[j].type===hosts[slot.row].type)];
    const options=starts.flatMap(start=>rows.map(row=>({start,row})));
    const free=options.find(s=>!clash(s,i,next,blocks));
    if(!free) return null;
    next[i]=free;
  }
  return next;
}
export function sampleLoops(people:Dossier[]):LoopData {
  const blocks:Block[]=[[0,12,4,"Team lunch"],[1,2,4,"Onboarding"],[2,4,4,"Other interview"],[2,14,12,"Quarterly review"],[2,26,6,"Customer visit"],[3,8,4,"Roadmap review"],[4,0,2,"Busy"],[5,0,6,"Prospect call"],[6,16,8,"Board prep"],[7,16,4,"Other interview"]];
  const items=people.filter(p=>p.stage==="Onsite"||p.stage==="Interview").sort((a,b)=>Number(b.stage==="Onsite")-Number(a.stage==="Onsite")).map((p,i)=>{
    const day=new Date(); day.setHours(12,0,0,0);
    for(let count=0;count<=i%5;){day.setDate(day.getDate()+1);if(day.getDay()!==0&&day.getDay()!==6) count++;}
    const localDay=[day.getFullYear(),String(day.getMonth()+1).padStart(2,"0"),String(day.getDate()).padStart(2,"0")].join("-");
    return {candidateId:p.id, day:localDay,timezone:"Asia/Kolkata",version:1,booked:false,
      sessions:[4,8,18,22].map((start,j)=>({start,row:(i+j)%8}))};
  });
  return {items,blocks};
}
