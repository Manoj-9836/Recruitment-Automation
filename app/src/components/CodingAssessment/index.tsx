import { useState } from "react";
import { Clock3 } from "lucide-react";
import { CodingIDE } from "./CodingIDE";
import { defaultSolution, type Solution } from "./solutions";
import type { CodingQuestion } from "./types";

export default function CodingAssessment({questions, roundName, seconds, onDraft, onComplete, submitting}:{
  questions:CodingQuestion[]; roundName:string; seconds:number; submitting:boolean;
  onDraft:(solutions:Record<string,Solution>)=>void; onComplete:()=>void;
}) {
  const [index,setIndex]=useState(0);
  const [solutions,setSolutions]=useState<Record<string,Solution>>({});
  const [confirm,setConfirm]=useState(false);
  const q=questions[index];
  const answered=Object.values(solutions).filter(s=>s.code.trim()).length;
  return <main className="coding-round"><header><h1>{roundName}</h1>
    <select aria-label="Choose problem" value={index} disabled={submitting} onChange={e=>setIndex(Number(e.target.value))}>
      {questions.map((item,i)=><option key={item.id} value={i}>Problem {i+1} of {questions.length}</option>)}
    </select><Clock3 size={16}/><time>{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,"0")}</time>
    {confirm ? <><span>{answered} of {questions.length} attempted. Submit all solutions?</span>
      <button disabled={submitting} onClick={()=>setConfirm(false)}>Keep editing</button>
      <button className="code-submit" disabled={submitting} onClick={onComplete}>{submitting?"Grading…":"Confirm submission"}</button></>
      :<button className="code-submit" disabled={submitting} onClick={()=>setConfirm(true)}>Submit assessment</button>}</header>
    <CodingIDE key={q.id} question={q} solution={solutions[q.id] ?? defaultSolution(q)} disabled={submitting}
      onChange={solution=>{const next={...solutions,[q.id]:solution};setSolutions(next);onDraft(next);}}/>
  </main>;
}
