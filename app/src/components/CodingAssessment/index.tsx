import { useState, useEffect } from "react";
import { CodingOnboarding } from "./CodingOnboarding";
import { CodingIDE } from "./CodingIDE";
import type { AssessmentState, CodingQuestion, EvalResult } from "./types";
import { ShieldCheck } from "lucide-react";
import { getCodingQuestions, evaluateCode } from "@/lib/api";

interface CodingAssessmentCompletePayload {
  score: number;
  submissions?: Record<string, string>;
  detailedResults?: Record<string, unknown>;
}

interface CodingAssessmentProps {
  jobId: string;
  roundName: string;
  onComplete: (score: CodingAssessmentCompletePayload) => void;
  timeLeftSeconds?: number;
  candidateId?: string;
}

export default function CodingAssessment({ 
  jobId, 
  roundName, 
  onComplete,
  timeLeftSeconds = 75 * 60
}: CodingAssessmentProps) {
  const [questions, setQuestions] = useState<CodingQuestion[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [state, setState] = useState<AssessmentState>({
    step: "onboarding",
    currentQuestionIndex: 0,
    submissions: {},
    results: {}
  });

  useEffect(() => {
    const loadQuestions = async () => {
      try {
        const data = await getCodingQuestions(jobId, roundName);
        if (data && data.questions && Array.isArray(data.questions)) {
          setQuestions(data.questions as CodingQuestion[]);
        } else {
          console.error("Invalid questions format received:", data);
        }
      } catch (err) {
        console.error("Failed to load coding questions", err);
      } finally {
        setIsLoading(false);
      }
    };
    loadQuestions();
  }, [jobId, roundName]);

  const handleStartTest = () => {
    setState(prev => ({ ...prev, step: "ide" }));
  };

  const handleRunCode = async (questionId: string, code: string) => {
    const question = questions.find(q => q.id === questionId);
    if (!question) return;
    
    const res = await evaluateCode({
      type: question.type,
      code,
      test_cases: question.test_cases.slice(0, 1)
    });
    return (res as EvalResult | undefined);
  };

  const handleRunTests = async (questionId: string, code: string) => {
    const question = questions.find(q => q.id === questionId);
    if (!question) return;
    
    const res = await evaluateCode({
      type: question.type,
      code,
      test_cases: question.test_cases,
      schema_sql: question.schema_sql
    });
    const typed = res as EvalResult | undefined;
    setState(prev => ({
      ...prev,
      results: { ...prev.results, [questionId]: typed }
    }));
    
    return typed;
  };

  const handleSubmit = (submissions: Record<string, string>) => {
    const resultsArray = Object.values(state.results) as EvalResult[];
    const totalScore = resultsArray.reduce((acc, curr) => acc + (curr?.score || 0), 0);
    const averageScore = resultsArray.length > 0 ? totalScore / questions.length : 0;
    
    onComplete({
      score: Math.round(averageScore),
      submissions,
      detailedResults: state.results
    });
  };

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-4">
          <div className="size-12 animate-spin rounded-full border-4 border-indigo-600 border-t-transparent" />
          <p className="font-bold text-slate-500 animate-pulse">Generating your technical assessment...</p>
        </div>
      </div>
    );
  }

  if (questions.length === 0) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-50">
        <div className="max-w-md rounded-2xl bg-white p-8 text-center shadow-xl">
          <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-red-50 text-red-600">
            <ShieldCheck className="size-6" />
          </div>
          <h2 className="mb-2 text-xl font-bold text-slate-900">Assessment Error</h2>
          <p className="mb-6 text-sm text-slate-500">
            We couldn't prepare your technical assessment at this time. 
            Please try again or contact support.
          </p>
          <button 
            onClick={() => window.location.reload()}
            className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-bold text-white transition hover:bg-indigo-700"
          >
            Retry Generation
          </button>
        </div>
      </div>
    );
  }

  if (state.step === "onboarding") {
    return <CodingOnboarding jobTitle={roundName} onComplete={handleStartTest} />;
  }

  return (
    <CodingIDE 
      questions={questions}
      onRunCode={handleRunCode}
      onRunTests={handleRunTests}
      onSubmit={handleSubmit}
      timeLeftSeconds={timeLeftSeconds}
    />
  );
}
