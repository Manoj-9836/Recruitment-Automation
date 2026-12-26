import { lazy, Suspense, useState } from "react";
import { Braces, Check, Code2, FileText, Play, Terminal, X } from "lucide-react";
import ReactMarkdown from "react-markdown";
import axios from "axios";
import { evaluateCode } from "@/lib/api";
import type { CodingQuestion, EvalResult } from "./types";
import "./coding.css";

const SourceEditor = lazy(()=>import("./SourceEditor"));
import {starters,defaultSolution,type Solution} from "./solutions";
export type {Solution} from "./solutions";

export function CodingIDE({question,solution,onChange,disabled=false,questionIndex,questionCount,onQuestionSelect}:{
  question:CodingQuestion; solution:Solution; onChange:(v:Solution)=>void; disabled?:boolean;
  questionIndex?:number; questionCount?:number; onQuestionSelect?:(index:number)=>void;
}) {
  const [custom,setCustom]=useState(false);
  const [input,setInput]=useState("");
  const [expected,setExpected]=useState("");
  const [busy,setBusy]=useState(false);
  const [feedback,setFeedback]=useState<{result:EvalResult;code:string;language:string;custom:boolean}|null>(null);
  const [error,setError]=useState("");
  const [plain,setPlain]=useState(false);
  const [caseIndex,setCaseIndex]=useState(0);
  const [drafts,setDrafts]=useState<Record<string,string>>({});
  const langs=question.type==="sql"?["sql"]:question.type==="frontend"?["javascript"]:["c","cpp","java","python"];
  const names:Record<string,string>={c:"C",cpp:"C++",java:"Java",python:"Python",javascript:"JavaScript",sql:"SQLite"};
  const suffix:Record<string,string>={c:"c",cpp:"cpp",java:"java",python:"py",javascript:"js",sql:"sql"};
  const currentFeedback=feedback?.custom===custom ? feedback : null;
  const selectedCase=currentFeedback?.result.results[caseIndex];
  const editable=!disabled && !busy;
  const supported=solution.language in starters;
  const textArea=<textarea className="code-plain" aria-label="Solution editor" spellCheck={false} value={solution.code} readOnly={!editable}
    onChange={e=>onChange({...solution,code:e.target.value})}/>;
  async function run() {
    setBusy(true); setError(""); setFeedback(null);
    try {
      const cases=custom?[{input,...(expected.length?{output:expected}:{})}]:question.test_cases;
      const result=await evaluateCode({type:question.type,language:solution.language,code:solution.code,
        test_cases:cases,schema_sql:question.schema_sql});
      setFeedback({result,code:solution.code,language:solution.language,custom});
      setCaseIndex(Math.max(0,result.results.findIndex(row=>row.status==="failed")));
    } catch (runError: unknown) {
      const detail = axios.isAxiosError<{detail?: string}>(runError) ? runError.response?.data?.detail : undefined;
      setError(typeof detail === "string" && detail ? detail : "The run could not finish. Your code is still here. Please try again.");
    }
    finally {setBusy(false);}
  }
  return <div className="code-grid">
    <section className="code-brief">
      {questionCount !== undefined && onQuestionSelect ? (
        <nav className="code-question-nav" aria-label="Coding questions">
          <span>Question</span>
          <div>{Array.from({length:questionCount},(_,index)=><button type="button" key={index}
            disabled={disabled} aria-current={index===questionIndex?"step":undefined}
            onClick={()=>onQuestionSelect(index)}>{index+1}</button>)}</div>
        </nav>
      ) : <div className="code-kicker"><FileText size={16}/> Problem</div>}
      <h2>{question.problem_title}</h2><div className="code-prose"><ReactMarkdown>{question.problem_description || question.question}</ReactMarkdown></div>
      {question.schema_sql && <><h3>Database schema</h3><pre>{question.schema_sql}</pre></>}
      {question.test_cases.length>0 && <><h3>Examples</h3>{question.test_cases.map((tc,i)=><details key={i} open={i===0}>
        <summary>Example {i+1}</summary><small>Input</small><pre>{tc.input || "(empty)"}</pre><small>Expected output</small><pre>{tc.output || "(empty)"}</pre>
      </details>)}</>}
    </section>
    <section className="code-work"><header className="code-toolbar"><b><Code2 size={18}/> Solution</b>
      <select aria-label="Programming language" value={solution.language} disabled={!editable} onChange={e=>{
        const language=e.target.value;setDrafts({...drafts,[solution.language]:solution.code});
        onChange({language,code:drafts[language] ?? (defaultSolution(question).language===language?defaultSolution(question).code:starters[language] ?? "")});
        setFeedback(null);
      }}>{langs.map(l=><option key={l} value={l}>{names[l]}</option>)}</select>
      <button onClick={()=>setPlain(!plain)}>{plain?"Rich editor":"Plain editor"}</button></header>
      <div className="code-file"><Braces size={14}/> solution.{suffix[solution.language]}</div>
      <div className="code-surface">{plain?textArea:<Suspense fallback={textArea}><SourceEditor {...solution} disabled={!editable} onChange={code=>onChange({...solution,code})}/></Suspense>}</div>
      <div className="code-console">
        <div className="code-console-bar">
          <b className="code-console-title"><Terminal size={16}/> Test console</b>
          <div className="code-modes" role="group" aria-label="Test input mode">
            <button aria-pressed={!custom} disabled={busy} onClick={()=>setCustom(false)}>Test cases ({question.test_cases.length})</button>
            <button aria-pressed={custom} disabled={busy} onClick={()=>setCustom(true)}>Custom input</button>
          </div>
          <p className="code-console-hint">
            {custom ? "Run your program with custom input." : "Run the supplied cases to compare your output."}
          </p>
          <button className="code-run" disabled={!editable || !supported || !solution.code.trim() || (!custom&&!question.test_cases.length)} onClick={run}>
            <Play size={14}/>{busy?"Running…":"Run code"}
          </button>
        </div>
        {custom && <div className="code-inputs"><label>Input<textarea maxLength={8000} value={input} onChange={e=>setInput(e.target.value)}/></label>
          <label>Expected output (optional)<textarea maxLength={8000} value={expected} onChange={e=>setExpected(e.target.value)}/></label></div>}
        {error && <p role="alert">{error}</p>}
        {!supported && <p>This saved response uses {names[solution.language]}. It can be submitted for rubric review.</p>}
        {currentFeedback && feedback && <div aria-live="polite"><strong>{feedback.custom?"Custom run":feedback.result.passed+" of "+feedback.result.total+" cases passed"}</strong>
          {feedback.code!==solution.code && <small> · Code changed since this run</small>}
          <div className="code-cases">{feedback.result.results.map((r,i)=><button key={i} aria-pressed={caseIndex===i} className={r.status} onClick={()=>setCaseIndex(i)}>
          {r.status==="passed"?<Check size={14}/>:<X size={14}/>}Case {i+1}</button>)}</div>
          {selectedCase && <><p>{selectedCase.message}</p><div className="code-comparison">{[["Input",selectedCase.input],["Expected",selectedCase.expected_output],["Your output",selectedCase.actual_output]].map(([label,value])=>value!=null && <div key={label}><small>{label}</small><pre>{value || "(empty)"}</pre></div>)}</div></>}
        </div>}
      </div>
    </section>
  </div>;
}
