import { useState, useEffect } from "react";
import type { ComponentType } from "react";
import ReactMarkdown from "react-markdown";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { 
  CheckCircle2, 
  ChevronRight, 
  Clock, 
  Info, 
  Layout, 
  Moon, 
  Play, 
  Settings, 
  Sun, 
  Terminal, 
  Trash2,
} from "lucide-react";

// Use native select for language picker to avoid portal/z-index issues
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { CodingQuestion, EvalResult, EvalTestResult } from "./types";

interface IDEProps {
   questions: CodingQuestion[];
   initialQuestionIndex?: number;
   onRunCode: (questionId: string, code: string) => Promise<EvalResult | undefined>;
   onRunTests: (questionId: string, code: string) => Promise<EvalResult | undefined>;
   onSubmit: (submissions: Record<string, string>) => void;
   timeLeftSeconds: number;
}

export function CodingIDE({ 
  questions, 
  initialQuestionIndex = 0,
  onRunCode,
  onRunTests,
  onSubmit,
  timeLeftSeconds
}: IDEProps) {
   const [currentIndex, setCurrentIndex] = useState(initialQuestionIndex);
   const [codes, setCodes] = useState<Record<string, string>>({});
   const [theme, setTheme] = useState<"light" | "vs-dark">("light");
   const [consoleTab, setConsoleTab] = useState("results");
   const [isRunning, setIsRunning] = useState(false);
   const [lastResult, setLastResult] = useState<EvalResult | null>(null);
   const [seconds, setSeconds] = useState(timeLeftSeconds);
   const [Monaco, setMonaco] = useState<ComponentType<Record<string, unknown>> | null>(null);
   const [monacoLoadError, setMonacoLoadError] = useState(false);
   const [language, setLanguage] = useState<string>(questions[initialQuestionIndex]?.solution_language || "python");

  useEffect(() => {
    const timer = setInterval(() => {
      setSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

   // Try to dynamically import Monaco editor. If it fails, we'll render a fallback textarea.
   useEffect(() => {
      let mounted = true;
      import("@monaco-editor/react")
         .then((mod) => {
            if (mounted) {
               const imported = mod as unknown;
               const comp = ((imported as { default?: ComponentType<Record<string, unknown>> }).default) ?? (imported as ComponentType<Record<string, unknown>>);
               setMonaco(comp);
            }
         })
         .catch((err) => {
            console.warn("Monaco editor failed to load, falling back to textarea.", err);
            if (mounted) {
              setMonaco(null);
              setMonacoLoadError(true);
            }
         });
      return () => {
         mounted = false;
      };
   }, []);

      // Sync language when the current question changes
      useEffect(() => {
         setLanguage(questions[currentIndex]?.solution_language ?? "python");
      }, [currentIndex, questions]);

      

   if (!questions || questions.length === 0) {
      return null; // Safety guard moved after hooks to satisfy rules-of-hooks
   }

   const currentQuestion = questions[currentIndex];

   // Generate a reasonable boilerplate for languages other than the provided one.
   const getBoilerplateFor = (lang: string) => {
      if (!currentQuestion) return "";
      const defaultBp = currentQuestion.boilerplate || "";
      if (lang === (currentQuestion.solution_language ?? "python")) return defaultBp;
      switch (lang) {
         case "javascript":
            return `// JavaScript solution\n// Implement your solution below\n`;
         case "cpp":
         case "c++":
            return `// C++ solution\n// Implement your solution below\n`;
         case "java":
            return `// Java solution\npublic class Solution {\n  public static void main(String[] args) {\n    // implement\n  }\n}\n`;
         default:
            return defaultBp;
      }
   };

   const handleLanguageChange = (next: string) => {
      if (!currentQuestion) {
         setLanguage(next);
         return;
      }
      setLanguage(next);
      // Only set a new boilerplate if the user hasn't modified the code for this question yet
      setCodes((prev) => {
         const existing = prev[currentQuestion.id];
         const defaultBp = currentQuestion.boilerplate || "";
         const isUnmodified = !existing || existing === defaultBp;
         if (isUnmodified) {
            return { ...prev, [currentQuestion.id]: getBoilerplateFor(next) };
         }
         return prev;
      });
   };

  const handleEditorChange = (value: string | undefined) => {
    if (value !== undefined) {
      setCodes(prev => ({ ...prev, [currentQuestion.id]: value }));
    }
  };

  const currentCode = codes[currentQuestion.id] || currentQuestion.boilerplate;

   const handleRun = async (isTest: boolean) => {
    setIsRunning(true);
    setConsoleTab("results");
    try {
      const result = isTest 
            ? await onRunTests(currentQuestion.id, currentCode)
            : await onRunCode(currentQuestion.id, currentCode);
         if (result) setLastResult(result);
      } catch (err) {
         // Log the error and surface a friendly message
         console.error("Code execution failed:", err);
         setLastResult({ score: 0, passed: 0, total: 0, results: [], error: "Execution failed. Please try again." });
    } finally {
      setIsRunning(false);
    }
  };

   return (
      <div className="flex h-screen w-full flex-col bg-white text-slate-900 overflow-hidden selection:bg-indigo-100">
      <div className="flex flex-1 overflow-hidden">
        {/* Pane 1: Navigation Sidebar (Narrow) */}
        <div className="flex w-16 flex-col items-center bg-slate-900 border-r border-slate-800 py-6">
          <div className="mb-8 flex size-10 items-center justify-center rounded-xl bg-indigo-600 font-bold text-white">
            <Layout className="size-5" />
          </div>

          <div className="mb-4 flex flex-col gap-3">
             {questions.map((_, i) => (
                <button
                  key={i}
                  onClick={() => setCurrentIndex(i)}
                  className={`flex size-10 items-center justify-center rounded-lg text-sm font-bold transition-all ${
                    currentIndex === i 
                      ? "bg-white text-indigo-600 shadow-lg scale-110" 
                      : "text-slate-500 hover:bg-slate-800 hover:text-white"
                  }`}
                >
                  {i + 1}
                </button>
             ))}
          </div>

          <div className="mt-auto flex flex-col items-center gap-6">
             <div className="flex flex-col items-center gap-1 text-[10px] font-black uppercase tracking-tighter text-emerald-400">
                <Clock className="size-4" />
                <span>{Math.floor(seconds / 60)}m</span>
             </div>
             <button className="text-slate-500 hover:text-white transition-colors">
                <Settings className="size-5" />
             </button>
          </div>
        </div>

        {/* Resizable Panes */}
        <ResizablePanelGroup orientation="horizontal" className="flex-1">
          {/* Pane 2: Problem Description */}
          <ResizablePanel defaultSize={35} minSize={20}>
             <div className="flex h-full flex-col border-r border-slate-100 bg-white">
                <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/50 px-6 py-4">
                   <div className="flex items-center gap-2">
                       <span className="text-xs font-bold text-slate-400 uppercase">
                         {currentQuestion.type === "sql" ? "Database" : currentQuestion.type === "frontend" ? "Frontend" : "Problem Solving"}
                       </span>
                   </div>
                   <Info className="size-4 text-slate-300 cursor-help" />
                </div>
                
                <div className="flex-1 overflow-y-auto px-8 py-10">
                   <h2 className="text-2xl font-black tracking-tight text-slate-900 mb-6 underline decoration-indigo-200 underline-offset-8">
                     {currentQuestion.problem_title}
                   </h2>
                   
                   <article className="prose prose-slate text-slate-900 prose-sm max-w-none prose-headings:text-slate-900 prose-headings:font-black prose-p:leading-relaxed prose-code:bg-slate-100 prose-code:px-1 prose-code:rounded prose-strong:text-slate-900">
                      <ReactMarkdown>{currentQuestion.problem_description}</ReactMarkdown>
                   </article>
                   
                   <div className="mt-12 space-y-4">
                      <h4 className="text-sm font-black uppercase tracking-widest text-slate-400">Example Input/Output</h4>
                      {currentQuestion.test_cases.slice(0, 1).map((tc, j) => (
                        <div key={j} className="rounded-xl border border-slate-100 bg-slate-50 p-4 font-mono text-xs">
                           <p className="mb-2 text-slate-400 font-bold uppercase tracking-tighter underline">Input:</p>
                           <pre className="text-slate-700 whitespace-pre-wrap">{tc.input}</pre>
                           <p className="my-2 text-slate-400 font-bold uppercase tracking-tighter underline">Output:</p>
                           <pre className="text-emerald-700 whitespace-pre-wrap">{tc.output}</pre>
                        </div>
                      ))}
                   </div>
                </div>
             </div>
          </ResizablePanel>

          <ResizableHandle className="w-1 bg-slate-100 hover:bg-indigo-300 transition-colors cursor-col-resize active:bg-indigo-500" />

          {/* Pane 3: Editor Area */}
          <ResizablePanel defaultSize={65}>
             <ResizablePanelGroup orientation="vertical">
                <ResizablePanel defaultSize={70} minSize={40}>
                   <div className="flex h-full flex-col bg-slate-50">
                    <div className="flex items-center justify-between bg-white border-b border-slate-100 px-4 py-3">
                                  <div className="flex items-center gap-4">
                                       <select
                                          value={language}
                                          onChange={(e) => handleLanguageChange(e.target.value)}
                                          className="h-8 w-36 bg-white text-slate-900 text-xs font-bold border border-slate-200 px-2 rounded transition-colors"
                                       >
                                          <option value="python">Python 3</option>
                                          <option value="javascript">JavaScript</option>
                                          <option value="cpp">C++ 17</option>
                                          <option value="java">Java 11</option>
                                       </select>
                                  </div>
                       
                       <div className="flex items-center gap-2">
                          <button 
                             onClick={() => setTheme(theme === "light" ? "vs-dark" : "light")}
                             className="flex size-8 items-center justify-center rounded-lg hover:bg-slate-100 text-slate-500 transition-all"
                          >
                             {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
                          </button>
                       </div>
                    </div>

                              <div className="flex-1 overflow-hidden">
                                 {Monaco === null && !monacoLoadError ? (
                                    <div className="flex h-full items-center justify-center bg-slate-50">
                                      <div className="flex flex-col items-center gap-3">
                                        <div className="size-8 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
                                        <p className="text-sm text-slate-500">Loading editor...</p>
                                      </div>
                                    </div>
                                 ) : Monaco ? (
                                    <Monaco
                                       height="100%"
                                       theme={theme}
                                       language={language}
                                       value={currentCode}
                                       onChange={(value: string | undefined) => handleEditorChange(value)}
                                       options={{
                                          fontSize: 14,
                                          minimap: { enabled: false },
                                          scrollBeyondLastLine: false,
                                          padding: { top: 16 },
                                          fontFamily: "JetBrains Mono, Menlo, Monaco, Lucida Console, monospace",
                                          lineHeight: 1.6,
                                          // Ensure caret and foreground use dark color on light background
                                          renderLineHighlight: "all",
                                       }}
                                    />
                                 ) : (
                                    <textarea
                                       className="h-full w-full resize-none border-0 bg-white p-4 font-mono text-sm outline-none"
                                       value={currentCode}
                                       onChange={(e) => handleEditorChange(e.target.value)}
                                       placeholder="Enter your code here..."
                                    />
                                 )}
                              </div>
                   </div>
                </ResizablePanel>

                <ResizableHandle className="h-1 bg-slate-100 hover:bg-indigo-300 transition-colors cursor-row-resize active:bg-indigo-500" />

                {/* Console Area */}
                <ResizablePanel defaultSize={30} minSize={15}>
                    <div className="flex h-full flex-col bg-white">
                       <Tabs value={consoleTab} onValueChange={setConsoleTab} className="flex-1 flex flex-col">
                          <div className="flex items-center justify-between border-b border-slate-100 px-4">
                             <TabsList className="h-10 bg-transparent border-none p-0 gap-6">
                                <TabsTrigger value="results" className="h-full border-b-2 border-transparent px-0 data-[state=active]:border-indigo-600 data-[state=active]:bg-transparent data-[state=active]:shadow-none rounded-none text-xs font-bold uppercase tracking-widest text-slate-400 data-[state=active]:text-indigo-600">
                                   Test Results
                                </TabsTrigger>
                                <TabsTrigger value="input" className="h-full border-b-2 border-transparent px-0 data-[state=active]:border-indigo-600 data-[state=active]:bg-transparent data-[state=active]:shadow-none rounded-none text-xs font-bold uppercase tracking-widest text-slate-400 data-[state=active]:text-indigo-600">
                                   Custom Input
                                </TabsTrigger>
                             </TabsList>
                             <div className="flex gap-2">
                                <button className="text-slate-300 hover:text-slate-500 transition-colors p-1" onClick={() => setLastResult(null)}>
                                  <Trash2 size={14} />
                                </button>
                             </div>
                          </div>
                          
                          <div className="flex-1 overflow-y-auto bg-slate-50/30 p-4">
                             <TabsContent value="results" className="m-0">
                                {isRunning ? (
                                   <div className="flex flex-col items-center justify-center py-10 text-slate-400">
                                      <Terminal className="size-8 animate-pulse mb-3" />
                                      <p className="text-xs font-bold animate-pulse">Executing code...</p>
                                   </div>
                                ) : lastResult ? (
                                   <div className="space-y-4">
                                      {lastResult.error ? (
                                         <div className="rounded-xl border border-red-100 bg-red-50 p-4 text-xs font-bold text-red-600">
                                            {lastResult.error}
                                         </div>
                                      ) : (
                                         <>
                                            <div className={`rounded-xl border p-4 ${
                                               lastResult.passed === lastResult.total 
                                                  ? "border-emerald-100 bg-emerald-50/50" 
                                                  : "border-amber-100 bg-amber-50/50"
                                            }`}>
                                               <div className="flex items-center justify-between mb-2">
                                                  <span className="text-xs font-bold uppercase tracking-widest text-slate-500">Execution Score</span>
                                                  <span className={`text-lg font-black ${
                                                     lastResult.score === 100 ? "text-emerald-700" : "text-amber-700"
                                                  }`}>{lastResult.score}%</span>
                                               </div>
                                               <div className="h-1.5 w-full rounded-full bg-slate-200">
                                                  <div 
                                                     className={`h-full rounded-full transition-all duration-1000 ${
                                                        lastResult.score === 100 ? "bg-emerald-500" : "bg-amber-500"
                                                     }`} 
                                                     style={{ width: `${lastResult.score}%` }} 
                                                  />
                                               </div>
                                            </div>
                                            
                                            <div className="grid grid-cols-1 gap-2">
                                               {lastResult.results?.map((res: EvalTestResult, idx: number) => (
                                                  <div key={idx} className="flex items-center justify-between rounded-lg bg-white border border-slate-100 p-3 shadow-sm">
                                                     <div className="flex items-center gap-3">
                                                        {res.status === "passed" ? (
                                                           <CheckCircle2 className="size-4 text-emerald-500" />
                                                        ) : (
                                                           <i className="size-4 rounded-full bg-amber-100 text-[10px] flex items-center justify-center font-bold text-amber-700">!</i>
                                                        )}
                                                        <span className="text-xs font-bold text-slate-600">Test Case {res.test_case}</span>
                                                     </div>
                                                     <span className={`text-[10px] font-black uppercase tracking-widest ${
                                                        res.status === "passed" ? "text-emerald-600" : "text-amber-600"
                                                     }`}>
                                                        {res.status}
                                                     </span>
                                                  </div>
                                               ))}
                                            </div>
                                         </>
                                      )}
                                   </div>
                                ) : (
                                   <p className="text-center py-10 text-xs text-slate-400 font-medium">Run your code to see the results here.</p>
                                )}
                             </TabsContent>
                             <TabsContent value="input" className="m-0 h-full">
                                <textarea 
                                   className="h-32 w-full rounded-xl border border-slate-100 bg-white p-4 font-mono text-xs focus:ring-1 focus:ring-indigo-600 outline-none" 
                                   placeholder="Enter test input here..."
                                />
                             </TabsContent>
                          </div>
                       </Tabs>

                       {/* Action Footer */}
                       <div className="flex items-center justify-between border-t border-slate-100 bg-white px-6 py-4">
                          <div className="flex gap-4">
                             <button
                                onClick={() => handleRun(false)}
                                disabled={isRunning}
                                className="h-10 px-6 border-2 border-indigo-100 text-indigo-600 font-bold hover:bg-indigo-50 hover:text-indigo-700 rounded-md disabled:opacity-50 disabled:cursor-not-allowed flex items-center"
                             >
                                <Play size={14} className="mr-2" /> Run Code
                             </button>
                             <button
                                onClick={() => handleRun(true)}
                                disabled={isRunning}
                                className="h-10 px-6 bg-slate-900 text-white font-bold hover:bg-slate-800 border-none shadow-lg rounded-md disabled:opacity-50 disabled:cursor-not-allowed flex items-center"
                             >
                                <Terminal size={14} className="mr-2" /> Run Tests
                             </button>
                          </div>
                          
                          <button
                             onClick={() => onSubmit(codes)}
                             className="h-10 px-10 bg-emerald-600 text-white font-black uppercase tracking-widest hover:bg-emerald-700 shadow-xl shadow-emerald-600/20 rounded-md flex items-center justify-center"
                          >
                             Submit <ChevronRight size={18} className="ml-1" />
                          </button>
                       </div>
                    </div>
                </ResizablePanel>
             </ResizablePanelGroup>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    </div>
  );
}
