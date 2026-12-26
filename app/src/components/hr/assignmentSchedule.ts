import { timeLabel } from "@/data/interviewLoops";
import type { AssignedRole } from "@/lib/api";

type Session = AssignedRole["candidates"][number]["sessions"][number];
const minute = 60_000;
export const starts = (slot: Session) => Date.parse(slot.day + "T" + timeLabel(slot.start) + ":00+05:30");
export const opens = (slot: Session) => starts(slot) - 5 * minute;
export const ends = (slot: Session) => starts(slot) + 45 * minute;

export function nextSession(jobs: AssignedRole[], now: number, query: string) {
  return jobs.flatMap(role=>role.candidates.flatMap(candidate=>{
    if(![candidate.name,role.title,role.department,role.location].some(v=>v?.toLowerCase().includes(query))) return [];
    return candidate.sessions.filter(slot=>slot.mine && slot.booked && ends(slot)>now)
      .map(slot=>({role,candidate,slot}));
  })).sort((a,b)=>starts(a.slot)-starts(b.slot))[0];
}
