import { openTestDevices } from "@/components/proctoring/mediaChecks";
import { CodingIDE } from "../CodingAssessment/CodingIDE";
import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import axios from "axios";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import { toast } from "react-toastify";
import {
  fetchCandidateScreening,
  startCandidateScreening,
  submitCandidateScreening,
} from "@/lib/api";
import type {
  CandidateScreeningState,
  ProctorSignal,
  ScreeningQuestion,
} from "@/types/recruitment";
import ProctoringOverlay from "@/components/proctoring/ProctoringOverlay";

type Props = {
  candidateId: string;
  jobTitle: string;
};

type ScreeningDraft = {
  answers: Record<
    string,
    { choiceIndex?: number; code?: string; language?: "c" | "cpp" | "java" | "python" | "javascript" }
  >;
  sectionIndex: number;
  questionIndex: number;
  proctorSignals: ProctorSignal[];
};

function draftStorageKey(candidateId: string): string {
  return `screening-draft-${candidateId}`;
}

function readDraft(candidateId: string): ScreeningDraft | null {
  try {
    const raw = window.localStorage.getItem(draftStorageKey(candidateId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ScreeningDraft>;
    return {
      answers: parsed.answers && typeof parsed.answers === "object" ? parsed.answers : {},
      sectionIndex: typeof parsed.sectionIndex === "number" && parsed.sectionIndex >= 0 ? parsed.sectionIndex : 0,
      questionIndex: typeof parsed.questionIndex === "number" && parsed.questionIndex >= 0 ? parsed.questionIndex : 0,
      proctorSignals: Array.isArray(parsed.proctorSignals) ? parsed.proctorSignals : [],
    };
  } catch {
    return null;
  }
}

function clearDraft(candidateId: string): void {
  try {
    window.localStorage.removeItem(draftStorageKey(candidateId));
  } catch {
    // Ignore storage errors
  }
}

function messageFrom(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const detail: unknown = error.response?.data?.detail;
    if (typeof detail === "string") return detail;
  }
  if (error instanceof Error) return error.message;
  return "The screening assessment could not be loaded.";
}

export default function CandidateScreening({ candidateId, jobTitle }: Props) {
  const [assessment, setAssessment] = useState<CandidateScreeningState | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [consent, setConsent] = useState(false);
  const [testActive, setTestActive] = useState(false);
  const [proctorState, setProctorState] = useState<"idle" | "starting" | "ready">("idle");
  const [proctorStream, setProctorStream] = useState<MediaStream | null>(null);
  const [proctorAudioContext, setProctorAudioContext] = useState<AudioContext | null>(null);
  const [sectionIndex, setSectionIndex] = useState(0);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [questionDirection, setQuestionDirection] = useState<-1 | 1>(1);
  const [answers, setAnswers] = useState<
    Record<string, { choiceIndex?: number; code?: string; language?: "c" | "cpp" | "java" | "python" | "javascript" }>
  >({});
  const [proctorSignals, setProctorSignals] = useState<ProctorSignal[]>([]);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    return () => {
      proctorStream?.getTracks().forEach((track) => track.stop());
      if (proctorAudioContext && proctorAudioContext.state !== "closed") {
        void proctorAudioContext.close();
      }
    };
  }, [proctorAudioContext, proctorStream]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    fetchCandidateScreening(candidateId)
      .then((result) => {
        if (active) {
          setAssessment(result);
          if (result.status === "submitted") {
            clearDraft(candidateId);
          } else {
            const draft = readDraft(candidateId);
            if (draft) {
              setAnswers(draft.answers);
              setProctorSignals(draft.proctorSignals);
              if (result.sections.length > 0) {
                const safeSection = Math.min(draft.sectionIndex, result.sections.length - 1);
                const maxQuestion = Math.max(0, result.sections[safeSection].questions.length - 1);
                setSectionIndex(safeSection);
                setQuestionIndex(Math.min(draft.questionIndex, maxQuestion));
              }
            }
          }
        }
      })
      .catch((loadError: unknown) => {
        if (active) setError(messageFrom(loadError));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [candidateId]);


  const recordSignal = useCallback((signal: ProctorSignal) => {
    setProctorSignals((previous) => [...previous, signal].slice(-100));
  }, []);

  const handleWarning = useCallback((count: number, reason: string) => {
    toast.warn(`Proctoring signal ${count}: ${reason}`, { autoClose: 5000 });
  }, []);
  const preventAutoSubmit = useCallback(() => undefined, []);

  const handleSetupStatus = useCallback((state: "ready" | "error", message?: string) => {
    if (state === "ready") {
      setProctorState("ready");
      setError("");
    } else {
      setTestActive(false);
      setProctorStream(null);
      setProctorAudioContext(null);
      setProctorState("idle");
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }
      setError(message || "Camera and microphone access is required for this assessment. Check your browser permissions and try again.");
    }
  }, []);

  useEffect(() => {
    if (!testActive) return;
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        recordSignal({
          type: "tab_switch",
          occurredAt: new Date().toISOString(),
          message: "The test page was moved out of view.",
        });
      }
    };
    const handleFullscreen = () => {
      if (!document.fullscreenElement) {
        recordSignal({
          type: "fullscreen_exit",
          occurredAt: new Date().toISOString(),
          message: "Fullscreen mode was exited.",
        });
        toast.warn("Fullscreen mode exited. This has been recorded for review.", {
          autoClose: 5000,
        });
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    document.addEventListener("fullscreenchange", handleFullscreen);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      document.removeEventListener("fullscreenchange", handleFullscreen);
    };
  }, [recordSignal, testActive]);

  async function beginAssessment() {
    setWorking(true);
    setError("");
    try {
      setAssessment(await startCandidateScreening(candidateId));
    } catch (err) {
      setError(messageFrom(err));
    } finally {
      setWorking(false);
    }
  }

  async function startTest() {
    if (!assessment?.sections.length) return;
    setWorking(true);
    setError("");
    setProctorState("starting");
    try {
      const { stream, audioContext } = await openTestDevices();
      setProctorStream(stream);
      setProctorAudioContext(audioContext);
      const draft = readDraft(candidateId);
      if (draft && assessment.sections.length > 0) {
        const safeSection = Math.min(draft.sectionIndex, assessment.sections.length - 1);
        const maxQuestion = Math.max(0, assessment.sections[safeSection].questions.length - 1);
        setSectionIndex(safeSection);
        setQuestionIndex(Math.min(draft.questionIndex, maxQuestion));
        setAnswers(draft.answers);
        setProctorSignals(draft.proctorSignals);
      } else {
        setSectionIndex(0);
        setQuestionIndex(0);
        setAnswers({});
        setProctorSignals([]);
      }
      setTestActive(true);
    } catch (startError: unknown) {
      setProctorState("idle");
      setProctorAudioContext(null);
      setError(
        startError instanceof Error
          ? startError.message
          : "Allow fullscreen, camera, and microphone access to start the test.",
      );
    } finally {
      setWorking(false);
    }
  }
  function setChoice(questionId: string, choiceIndex: number) {
    setAnswers((previous) => ({
      ...previous,
      [questionId]: { ...previous[questionId], choiceIndex },
    }));
  }

  function setCode(
    questionId: string,
    value: string,
    language: "c" | "cpp" | "java" | "python" | "javascript",
  ) {
    setAnswers((previous) => ({
      ...previous,
      [questionId]: { ...previous[questionId], code: value, language },
    }));
  }

  useEffect(() => {
    if (!testActive || !assessment || assessment.status === "submitted") {
      return;
    }
    try {
      const draft: ScreeningDraft = {
        answers,
        sectionIndex,
        questionIndex,
        proctorSignals,
      };
      window.localStorage.setItem(draftStorageKey(candidateId), JSON.stringify(draft));
    } catch {
      // Ignore storage errors
    }
  }, [answers, assessment, candidateId, proctorSignals, questionIndex, sectionIndex, testActive]);

  async function submitAssessment() {
    if (!assessment) return;
    const questions = assessment.sections.flatMap((section) => section.questions);
    const unanswered = questions.find(
      (question) =>
        question.options &&
        answers[question.id]?.choiceIndex === undefined,
    );
    if (unanswered) {
      setError("Answer every multiple-choice question before submitting.");
      const sectionIndexForQuestion = assessment.sections.findIndex((section) =>
        section.questions.some((question) => question.id === unanswered.id),
      );
      setSectionIndex(sectionIndexForQuestion);
      setQuestionIndex(
        assessment.sections[sectionIndexForQuestion].questions.findIndex(
          (question) => question.id === unanswered.id,
        ),
      );
      return;
    }

    setWorking(true);
    setError("");
    try {
      const result = await submitCandidateScreening(candidateId, {
        answers: questions.map((question) => ({
          questionId: question.id,
          ...(question.options
            ? { choiceIndex: answers[question.id].choiceIndex }
            : {
                code: answers[question.id]?.code ?? "",
                language: answers[question.id]?.language ?? "python",
              }),
        })),
        proctorSignals,
      });
      setAssessment(result);
      clearDraft(candidateId);
      setTestActive(false);
      proctorStream?.getTracks().forEach((track) => track.stop());
      setProctorStream(null);
      setProctorAudioContext(null);
      setProctorState("idle");
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }
      toast.success("Test submitted successfully.");
    } catch (submitError: unknown) {
      setError(messageFrom(submitError));
    } finally {
      setWorking(false);
    }
  }

  function changeQuestion(direction: -1 | 1) {
    if (!assessment) return;
    const section = assessment.sections[sectionIndex];
    const question = section.questions[questionIndex];
    if (direction > 0 && question.options && answers[question.id]?.choiceIndex === undefined) {
      setError("Choose an answer before continuing.");
      return;
    }
    setError("");
    setQuestionDirection(direction);
    const nextIndex = questionIndex + direction;
    if (nextIndex < 0) {
      if (sectionIndex > 0) {
        const previousSection = assessment.sections[sectionIndex - 1];
        setSectionIndex(sectionIndex - 1);
        setQuestionIndex(previousSection.questions.length - 1);
      }
      return;
    }
    if (nextIndex >= section.questions.length) {
      if (sectionIndex < assessment.sections.length - 1) {
        setSectionIndex(sectionIndex + 1);
        setQuestionIndex(0);
      }
      return;
    }
    setQuestionIndex(nextIndex);
  }

  function selectQuestion(index: number) {
    if (index !== questionIndex) {
      setQuestionDirection(index > questionIndex ? 1 : -1);
    }
    setQuestionIndex(index);
  }

  if (loading) {
    return <div className="rounded-xl border bg-white p-6 text-sm text-slate-500">Loading assigned screening tests…</div>;
  }

  if (error && !assessment && !loading) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-800" role="alert">
        {error}
      </div>
    );
  }

  if (assessment?.status === "submitted") {
    return (
      <section className="space-y-4 rounded-xl border border-emerald-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <CheckCircle2 className="text-emerald-600" size={24} />
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Test submitted
            </h2>
          </div>
        </div>
        <p className="text-sm text-slate-600">
          Your tests have been sent for evaluation. Our recruiters will contact you if you meet the requirements.
        </p>
      </section>
    );
  }

  const section = assessment?.sections[sectionIndex];
  const question: ScreeningQuestion | undefined = section?.questions[questionIndex];
  const sectionProgress = section?.questions.length
    ? Math.round(((questionIndex + 1) / section.questions.length) * 100)
    : 0;

  return (
    <section className={testActive ? "screening-session" : "space-y-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"}>
      {testActive && assessment && (
        <header className="screening-session-topbar">
          <div className="screening-session-brand">
            <b>HireFlow</b>
            <span>{jobTitle} · Assessment</span>
          </div>
          <ol className="screening-stage-list" aria-label="Assessment sections">
            {assessment.plan.map((item, index) => (
              <li className={index === sectionIndex ? "is-current" : index < sectionIndex ? "is-complete" : ""} key={item.type}>
                <span>{index < sectionIndex ? <Check size={13} /> : index + 1}</span>
                <b>{item.title}</b>
              </li>
            ))}
          </ol>
          <span className="screening-signal-count">
            <AlertTriangle size={14} /> {proctorSignals.length} integrity signal{proctorSignals.length === 1 ? "" : "s"} recorded
          </span>
          <div className="screening-device-status">
            <ProctoringOverlay
              stream={proctorStream}
              audioContext={proctorAudioContext}
              onWarningTriggered={handleWarning}
              onAutoSubmit={preventAutoSubmit}
              onSetupStatus={handleSetupStatus}
              onSignal={recordSignal}
              detectNoise
              autoSubmitOnMaxWarnings={false}
            />
          </div>
        </header>
      )}
      {!assessment?.sections.length || assessment.sections.length < assessment.plan.length ? (
        <>
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-1 text-indigo-600" />
            <div>
              <h2 className="text-lg font-bold text-slate-900">Your screening assessments</h2>
              <p className="text-sm text-slate-600">{jobTitle}</p>
            </div>
          </div>
          <ol className="space-y-2">
            {(assessment?.plan ?? []).map((item, index) => (
              <li className="flex justify-between rounded-lg bg-slate-50 px-4 py-3 text-sm" key={item.type}>
                <span><b>{index + 1}. {item.title}</b></span>
                <span>{item.questionCount} {item.questionCount === 1 ? "question" : "questions"}</span>
              </li>
            ))}
          </ol>
          <label className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
              className="mt-1"
            />
            <span>
              I consent to local camera and microphone signal checks during the test. No video or audio recording is saved.
              Automated signals may be inaccurate, are shown to reviewers for human review, and do not automatically
              decide my application.
            </span>
          </label>
          {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
          <button
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-700 px-5 py-3 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!consent || working}
            onClick={beginAssessment}
          >
            {working && <Loader2 size={16} className="animate-spin" />}
            {working ? "Loading saved tests…" : "Agree and begin"}
          </button>
        </>
      ) : proctorState !== "ready" ? (
        <div className="space-y-3">
          <h2 className="text-lg font-bold text-slate-900">
            {proctorState === "starting" ? "Checking your camera and microphone…" : "Your screening tests"}
          </h2>
          <p className="text-sm text-slate-600">
            Your tests are ready. Camera and microphone checks run locally. No recordings are saved.
          </p>
          <ol className="space-y-2">
            {assessment.plan.map((item, index) => (
              <li className="flex justify-between rounded-lg bg-slate-50 px-4 py-3 text-sm" key={item.type}>
                <span><b>{index + 1}. {item.title}</b></span>
                <span>
                  {item.questionCount} {item.questionCount === 1 ? "question" : "questions"}
                </span>
              </li>
            ))}
          </ol>
          <label className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
              className="mt-1"
            />
            <span>
              I consent to local camera and microphone signal checks. No recordings are saved, and automated signals are
              review flags only.
            </span>
          </label>
          {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
          {proctorState === "idle" && (
            <button
              className="rounded-lg bg-indigo-700 px-5 py-3 font-semibold text-white disabled:opacity-50"
              disabled={!consent || working}
              onClick={startTest}
            >
              {working ? "Starting…" : "Start test"}
            </button>
          )}
        </div>
      ) : (
        <>
          {question && (
            question.options ? (
              <div className="screening-test-content is-mcq">
                <nav className="mcq-question-nav" aria-label="Assessment questions">
                  <span>Questions</span>
                  <div>{section?.questions.map((item, index) => (
                    <button
                      type="button"
                      key={index}
                      className={answers[item.id]?.choiceIndex !== undefined ? "is-completed" : ""}
                      disabled={working}
                      aria-label={`Go to question ${index + 1}${answers[item.id]?.choiceIndex !== undefined ? ", completed" : ""}`}
                      aria-current={index === questionIndex ? "step" : undefined}
                      onClick={() => selectQuestion(index)}
                    >
                      {index + 1}
                    </button>
                  ))}</div>
                </nav>
                <AnimatePresence mode="wait" initial={false} custom={questionDirection}>
                <motion.div
                  key={question.id}
                  className="mcq-content-panel"
                  custom={questionDirection}
                  variants={{
                    enter: (direction: number) => ({
                      opacity: 0,
                      x: prefersReducedMotion ? 0 : direction * 36,
                    }),
                    center: { opacity: 1, x: 0 },
                    exit: (direction: number) => ({
                      opacity: 0,
                      x: prefersReducedMotion ? 0 : direction * -36,
                    }),
                  }}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  transition={{ duration: prefersReducedMotion ? 0.12 : 0.28, ease: "easeInOut" }}
                >
                  <section className="mcq-question-panel">
                    <div className="mcq-question-copy">
                      <span>{section?.title}</span>
                      <h2>{question.title || `Question ${questionIndex + 1}`}</h2>
                      <p>{question.prompt}</p>
                    </div>
                  </section>
                  <fieldset className="mcq-options-panel">
                    <legend>Choose your answer</legend>
                    {question.options.map((option, index) => (
                      <label className={`mcq-option${answers[question.id]?.choiceIndex === index ? " is-selected" : ""}`} key={`${question.id}-${index}`}>
                        <input
                          type="radio"
                          name={question.id}
                          checked={answers[question.id]?.choiceIndex === index}
                          onChange={() => setChoice(question.id, index)}
                        />
                        <span>{option}</span>
                      </label>
                    ))}
                  </fieldset>
                </motion.div>
                </AnimatePresence>
              </div>
            ) : (
              <div className="screening-test-content is-coding">
                <CodingIDE key={question.id} question={{id:question.id,type:"coding",question:question.prompt,
                  problem_title:question.title || "Coding problem",problem_description:question.prompt,
                  boilerplate:question.starter_code ?? "",test_cases:question.test_cases ?? []}}
                  solution={{code:answers[question.id]?.code ?? question.starter_code ?? "",language:answers[question.id]?.language ?? "python"}}
                  disabled={working}
                  questionIndex={questionIndex} questionCount={section?.questions.length}
                  onQuestionSelect={selectQuestion}
                  onChange={s=>setCode(question.id,s.code,s.language as "c"|"cpp"|"java"|"python"|"javascript")}/>
              </div>
            )
          )}

          {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
          <footer className="screening-session-footer">
            <button
              className="screening-nav-button is-previous"
              disabled={sectionIndex === 0 && questionIndex === 0}
              onClick={() => changeQuestion(-1)}
            >
              <ArrowLeft size={15} /> Previous
            </button>
            {assessment.sections.length === assessment.plan.length &&
            sectionIndex === assessment.plan.length - 1 &&
            questionIndex === (section?.questions.length ?? 0) - 1 ? (
              <button
                className="screening-nav-button is-submit"
                disabled={working}
                onClick={submitAssessment}
              >
                {working ? "Submitting…" : "Submit all tests"}
              </button>
            ) : (
              <button
                className="screening-nav-button is-next"
                onClick={() => changeQuestion(1)}
              >
                Next <ArrowRight size={15} />
              </button>
            )}
            <div className="screening-question-progress">
              <span>Question {questionIndex + 1} of {section?.questions.length ?? 0}</span>
              <div role="progressbar" aria-label="Question progress" aria-valuenow={sectionProgress} aria-valuemin={0} aria-valuemax={100}>
                <i style={{ width: `${sectionProgress}%` }} />
              </div>
            </div>
          </footer>
        </>
      )}
    </section>
  );
}
