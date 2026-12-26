import { mergeChanges, retryDelay } from "@/lib/paging";
import { isAxiosError } from "axios";
import { openTestDevices, checkDevice } from "@/components/proctoring/mediaChecks";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { DeskMark } from "@/components/layout/DeskShell";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ToastContainer } from "react-toastify";
import { toast } from "react-toastify";
import { AlertTriangle, CheckCircle2, Clock3, FileDown, Loader2, Mic, Target, Video } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AccountSetup, RecruiterWorkspace } from "@/components/hr/RecruiterWorkspace";
import LoginScreen from "@/components/auth/LoginScreen";
import JobApplicationForm from "@/components/auth/JobApplicationForm";
import HRDashboard from "@/components/hr/HRDashboard";
import CandidateInterviews from "@/components/common/CandidateInterviews";
import PortalInterviewRoom from "@/components/common/PortalInterviewRoom";
import { INTERVIEW_ROUNDS } from "@/data/recruitment";
import { fetchCandidateInterviews, candidateChanges, streamCandidates, fetchCandidates, fetchJobs, loginWithCredentials, reportInterviewWarning, candidateLogin, clearCandidateTokens, verifyCandidateToken, setHrAuthToken, loadRoundQuestions, submitRoundScore, getCandidateRoundScores } from "@/lib/api";
import type { InterviewMeeting, JobPosting, ResumeCandidate, Role } from "@/types/recruitment";
import "react-toastify/dist/ReactToastify.css";
import "./App.css";
import "./desk.css";
import "./desk-panels.css";
import "./compact-desk.css";
import "./reference-workspace.css";
import "./components/hr/jobs-workspace.css";
import CandidateWorkspace from "@/components/candidate/CandidateWorkspace";
import "./components/candidate/candidate-workspace.css";
import { useConfirmDialog } from "@/hooks/use-confirm-dialog";

const CandidateScreening = lazy(() => import("@/components/screening/CandidateScreening"));
const ProctoringOverlay = lazy(() => import("@/components/proctoring/ProctoringOverlay"));
type CodingSolution = import("@/components/CodingAssessment/CodingIDE").Solution;
type CodingQuestion = import("@/components/CodingAssessment/types").CodingQuestion;
const CodingAssessment = lazy(() => import("@/components/CodingAssessment"));

type InterviewQuestion = {
  id: string;
  question: string;
  options: string[];
};

type RoundScore = {
  roundName: string;
  correct: number;
  total: number;
};

type ReportCardData = {
  candidateName: string;
  jobRole: string;
  completedAt: string;
  totalCorrect: number;
  totalQuestions: number;
  percentage: number;
  roundScores: RoundScore[];
};

function App() {
  const params = new URLSearchParams(window.location.search);
  const [setup,setSetup] = useState(()=>{
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    for (const audience of ["candidate","recruiter"] as const) {
      const token = fragment.get("setup-"+audience);
      if (token) return {audience,token};
    }
    return null;
  });
  const previewApplication = !params.has("apply") && params.has("previewApplication");
  const applySlug = params.get("apply") ?? params.get("previewApplication");
  const [isLoginLoading, setIsLoginLoading] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [backendConnected, setBackendConnected] = useState(false);
  const [isHydratingFromBackend, setIsHydratingFromBackend] = useState(true);
  const [role, setRole] = useState<Role | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [candidateId, setCandidateId] = useState<string | null>(null);
  const [resumeData, setResumeData] = useState<ResumeCandidate[]>([]);

  const [jobPostings, setJobPostings] = useState<JobPosting[]>([]);
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    clearCandidateTokens();
    setHrAuthToken(null);
  }, []);

  useEffect(() => {
    if (applySlug || !isAuthenticated || role === "recruiter") {
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    const hr = role === "hr";
    let cursor: string | undefined;
    let timer = 0;
    let ready = false;
    let failures = 0;
    setIsHydratingFromBackend(true);

    async function connect() {
      timer = 0;
      try {
        if (!ready) {
          // Take the watermark before paging. The stream replays any commits
          // made during hydration, then waits for changes on this connection.
          if (hr) cursor = (await candidateChanges(undefined, signal)).cursor;
          const [items, jobs] = await Promise.all([fetchCandidates(hr, signal), fetchJobs(signal)]);
          if (signal.aborted) return;
          setResumeData(items);
          setJobPostings(jobs);
          setBackendConnected(true);
          setIsHydratingFromBackend(false);
          ready = true;
          failures = 0;
        }
        await streamCandidates(cursor, signal, ({items, deleted, cursor: next}) => {
          if (signal.aborted) return;
          if (hr) {
            if (!next || !deleted) throw new Error("Invalid candidate feed cursor");
            if (items.length || deleted.length) {
              setResumeData(previous => mergeChanges(previous, {items, deleted}));
            }
            cursor = next;
          } else {
            setResumeData(items);
          }
          failures = 0;
        });
      } catch (error) {
        if (signal.aborted) return;
        const denied = isAxiosError(error) && [401, 403].includes(error.response?.status ?? 0);
        if (!ready || denied) {
          setBackendConnected(false);
          setIsHydratingFromBackend(false);
        }
        if (denied) return;
      }
      if (!signal.aborted) {
        timer = window.setTimeout(connect, retryDelay(ready ? 1000 : 5000, failures++) + Math.random() * 500);
      }
    }
    function resume() {
      if (timer && !document.hidden) {
        window.clearTimeout(timer);
        void connect();
      }
    }
    void connect();
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [applySlug, isAuthenticated, role, reloadCount]);


  const onLogin = async (role: "hr" | "candidate") => {
    const normalizedUsername = username.trim().toLowerCase();
    const normalizedPassword = password;

    if (!normalizedUsername || !normalizedPassword) {
      setLoginError("Enter username and password.");
      return;
    }

    setIsLoginLoading(true);

    try {
      if (role === "hr") {
        // HR Login
        const response = await loginWithCredentials(normalizedUsername, normalizedPassword);
        if (!response.authenticated || !response.access_token) {
          setLoginError(response.message || "Login failed. Check email and password.");
          return;
        }

        setRole(response.role);
        setLoginError("");
        setIsAuthenticated(true);
      } else {
        // Candidate Login
        try {
          await candidateLogin(normalizedUsername, normalizedPassword);
          
          // Verify token and get candidate info
          const verifyResponse = await verifyCandidateToken();
          
          setCandidateId(verifyResponse.candidateId);
          setRole("candidate");
          setLoginError("");
          setIsAuthenticated(true);
        } catch (err) {
          const error = err as { response?: { data?: { detail?: string } } };
          const errorMessage =
            error?.response?.data?.detail || "Login failed. Check email and password.";
          setLoginError(errorMessage);
          clearCandidateTokens(); // Clear any tokens on error
        }
      }
    } catch {
      setLoginError("Unable to connect to auth service.");
    } finally {
      setIsLoginLoading(false);
    }
  };

  const onChangeUsername = (value: string) => {
    setUsername(value);
    if (loginError) {
      setLoginError("");
    }
  };

  const onChangePassword = (value: string) => {
    setPassword(value);
    if (loginError) {
      setLoginError("");
    }
  };

  const onLogout = () => {
    setIsHydratingFromBackend(true);
    setBackendConnected(false);
    setResumeData([]);
    setJobPostings([]);
    clearCandidateTokens(); // Clear JWT tokens
    setHrAuthToken(null);
    setIsAuthenticated(false);
    setRole(null);
    setUsername("");
    setPassword("");
    setLoginError("");
    setCandidateId(null);
  };

  return (
      <div className="min-h-screen bg-background text-foreground">
        <AnimatePresence mode="wait">
          {setup ? <AccountSetup {...setup} onDone={email=>{window.history.replaceState(null,"",window.location.pathname+window.location.search);setSetup(null);setUsername(email);}}/> : applySlug ? (
            <JobApplicationForm key="apply" applySlug={applySlug} preview={previewApplication} />
          ) : !isAuthenticated || !role ? (
            <LoginScreen
              key="login"
              username={username}
              password={password}
              loginError={loginError}
              setUsername={onChangeUsername}
              setPassword={onChangePassword}
              onLogin={onLogin}
              isLoading={isLoginLoading}
            />
          ) : role === "recruiter" ? <RecruiterWorkspace onLogout={onLogout}/> : isHydratingFromBackend || !backendConnected ? (
            <div className="portal-canvas grid place-items-center p-5"><section className="desk-panel p-6 space-y-4" role="status">
              <span className="portal-brand"><DeskMark /> HireFlow</span>
              <h2>{isHydratingFromBackend ? "Opening your workspace…" : "Workspace unavailable"}</h2>
              {!isHydratingFromBackend && <><p>The recruitment service could not be reached.</p><div className="flex gap-2"><button className="ink-button" onClick={() => setReloadCount(n=>n+1)}>Try again</button><button className="paper-button" onClick={onLogout}>Sign out</button></div></>}
            </section></div>
          ) : role === "hr" ? (
            <HRDashboard
              key="hr"
              resumes={resumeData}
              setResumes={setResumeData}
              jobs={jobPostings}
              setJobs={setJobPostings}
              onLogout={onLogout}
            />
          ) : role === "candidate" && candidateId ? (
            <CandidateDashboard
              key="candidate"
              candidateId={candidateId}
              resumes={resumeData}
              setResumes={setResumeData}
              jobs={jobPostings}
              onLogout={onLogout}
            />
          ) : null}
        </AnimatePresence>
        <ToastContainer
          position="bottom-center"
          autoClose={2500}
          hideProgressBar
          newestOnTop
          closeOnClick
          pauseOnHover
          theme="dark"
          toastStyle={{ fontFamily: "var(--font-ui)", fontSize: 13 }}
        />
      </div>
  );
}

type CandidateDashboardProps = {
  candidateId: string;
  resumes: ResumeCandidate[];
  setResumes: Dispatch<SetStateAction<ResumeCandidate[]>>;
  jobs: JobPosting[];
  onLogout: () => void;
};

function CandidateDashboard({ candidateId, resumes, setResumes, jobs, onLogout }: CandidateDashboardProps) {
  const reducedMotion = useReducedMotion();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [workspaceTab,setWorkspaceTab] = useState<"Applications"|"Assessments"|"Interviews">(()=>new URLSearchParams(window.location.search).get("view")==="interviews"?"Interviews":"Applications");
  type PreflightCheckKey = "camera" | "microphone" | "environment";
  type PreflightCheckState = "idle" | "checking" | "passed" | "failed";

  const [selectedJobId, setSelectedJobId] = useState<string | null>(()=>{
    const id=new URLSearchParams(window.location.search).get("application");
    return resumes.some(person=>person.id===id) ? id : candidateId;
  });
  const [examChecksReady,setExamChecksReady]=useState(false);
  const [isInInterview, setIsInInterview] = useState(false);
  const [isExamWarningOpen, setIsExamWarningOpen] = useState(false);
  const [isPreflightOpen, setIsPreflightOpen] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [submitting,setSubmitting] = useState(false);
  const submissionLock = useRef(false);
  const codingTicket = useRef("");
  const codingDrafts = useRef<Record<string,CodingSolution>>({});
  const [proctorStream, setProctorStream] = useState<MediaStream | null>(null);
  const [proctorAudioContext, setProctorAudioContext] = useState<AudioContext | null>(null);
  useEffect(() => {
    return () => {
      proctorStream?.getTracks().forEach((track) => track.stop());
      if (proctorAudioContext && proctorAudioContext.state !== "closed") {
        void proctorAudioContext.close();
      }
    };
  }, [proctorAudioContext, proctorStream]);
  const [hasEnteredFullscreen, setHasEnteredFullscreen] = useState(false);
  const [pendingLaunchRoundIndex, setPendingLaunchRoundIndex] = useState<number | null>(null);
  const [completedRoundsCount, setCompletedRoundsCount] = useState(0);
  const processingRoundIndex = submitting ? (pendingLaunchRoundIndex ?? 0) : null;
  const [preflightChecks, setPreflightChecks] = useState({
    camera: false,
    microphone: false,
    environment: false,
  });
  const [preflightStatus, setPreflightStatus] = useState<Record<PreflightCheckKey, PreflightCheckState>>({
    camera: "idle",
    microphone: "idle",
    environment: "idle",
  });
  const [preflightMessages, setPreflightMessages] = useState<Record<PreflightCheckKey, string>>({
    camera: "",
    microphone: "",
    environment: "",
  });
  const [roundDeadline, setRoundDeadline] = useState(0);
  const [currentRound, setCurrentRound] = useState(0);
  const [dynamicQuestionsByRound, setDynamicQuestionsByRound] = useState<Record<number, InterviewQuestion[]>>({});
  const [isLoadingRound, setIsLoadingRound] = useState(false);
  const [isCompleted, setIsCompleted] = useState(false);
  const [selectedAnswersByRound, setSelectedAnswersByRound] = useState<Record<number, number[]>>({});
  const [reportCard, setReportCard] = useState<ReportCardData | null>(null);
  
    // Round scores state - stores scores fetched from backend
  const [roundScores, setRoundScores] = useState<import("@/lib/api").RoundScore[]>([]);
  const [isLoadingRoundScores, setIsLoadingRoundScores] = useState(true);
  const [scoreError,setScoreError]=useState(false);
  const [scoreAttempt,retryScores]=useState(0);

  // Waiting window state
  const [isReadyToStart, setIsReadyToStart] = useState(false); // Show Start Exam button
  const [candidateMeetings, setCandidateMeetings] = useState<InterviewMeeting[]>([]);
  const [isMeetingsLoading, setIsMeetingsLoading] = useState(false);
  const [meetingsError,setMeetingsError]=useState(false);
  const [meetingsAttempt,retryMeetings]=useState(0);
  const [activePortalMeeting, setActivePortalMeeting] = useState<InterviewMeeting | null>(null);
  const [portalTalkingPoints, setPortalTalkingPoints] = useState<string[]>([]);
  const autoSubmittedRef = useRef(false);
  const autoSubmitRoundRef = useRef<(reason: "fullscreen-exit" | "tab-switch" | "proctor-violation") => void>(() => {});
  const selectedSource =
    resumes.find((item) => item.id === candidateId && (item.status === "selected" || item.authorizationStatus === "credentials_sent" || item.authorizationStatus === "authorized" || item.authorizationStatus === "portal_accessed")) ??
    resumes.find((item) => item.id === candidateId && item.status !== "interview_completed") ??
    resumes.find((item) => item.id === candidateId) ??
    null;
  const candidateEmail = selectedSource?.email?.trim().toLowerCase() ?? null;
  const appliedResumeItems = candidateEmail
    ? resumes.filter((item) => item.email.trim().toLowerCase() === candidateEmail)
    : selectedSource
      ? [selectedSource]
      : [];
  const normalizedAppliedJobs = appliedResumeItems.map((item) =>
    item.status === "pending" && !item.pipelineStage && (item.authorizationStatus === "authorized" || item.authorizationStatus === "credentials_sent" || item.authorizationStatus === "portal_accessed")
      ? { ...item, status: "selected" as const }
      : item,
  );
  const selectedInterviewJob = selectedSource;
  const appliedJobs = normalizedAppliedJobs;
  const selectedJob = appliedJobs.find((item) => item.id === selectedJobId) ?? null;
  const interviewApplicationId = selectedJob?.id ?? candidateId;

  useEffect(() => {
    if (resumes.length === 0 || !candidateEmail) {
      return;
    }
    const selfRecord = resumes.find((item) => item.id === candidateId);
    if (!selfRecord) {
      toast.error("Your application record is no longer available. Please contact HR.");
      clearCandidateTokens();
      onLogout();
    }
  }, [candidateEmail, candidateId, onLogout, resumes]);
  const actualJob =
    jobs.find((job) => job.id === selectedJob?.jobId) ??
    jobs.find((job) => selectedJob && job.title.toLowerCase() === selectedJob.jobRole.toLowerCase());
  const currentJobRounds = actualJob?.interviewRounds?.length 
    ? actualJob.interviewRounds.map((r: string | { name?: string }) => typeof r === 'string' ? r : r.name || String(r))
    : INTERVIEW_ROUNDS;

  const currentRoundQuestions = dynamicQuestionsByRound[currentRound] ?? [];
  const allPreflightChecksDone = Object.values(preflightChecks).every(Boolean);
  const isAnyPreflightChecking = Object.values(preflightStatus).some((state) => state === "checking");
  function handleSelectJob(job: ResumeCandidate) {
    if (job.id === selectedJobId) return;
    setPendingLaunchRoundIndex(null);
    setSelectedAnswersByRound({});
    setReportCard(null);
    setIsCompleted(false);
    setRoundScores([]);
    setCompletedRoundsCount(0);
    setIsLoadingRoundScores(true);
    setSelectedJobId(job.id);
  }

  const selectedRoleId = actualJob?.id;
  const selectedStatus = selectedJob?.status;
  const roundCount = currentJobRounds.length;
  useEffect(() => {
    let active = true;
    setIsLoadingRoundScores(true);
    setScoreError(false);
    Promise.all([...new Set([candidateId,selectedJobId || candidateId])].map(id=>getCandidateRoundScores(id))).then(groups=>{
      const scores=[...new Map(groups.flat().filter(s=>s.jobId===selectedRoleId).map(s=>[s.roundIndex,s])).values()];
      if (!active) return;
      const relevant = scores.filter(s=>s.jobId===selectedRoleId && s.isCompleted);
      setRoundScores(relevant);
      const completed = relevant.reduce((max,s)=>Math.max(max,s.roundIndex+1),0);
      setCompletedRoundsCount(selectedStatus==="interview_completed" ? roundCount : completed);
    }).catch(()=>{
      if(active){setRoundScores([]);setScoreError(true);}
    }).finally(()=>{if(active)setIsLoadingRoundScores(false);});
    return ()=>{active=false;};
  }, [candidateId,selectedJobId,selectedRoleId,selectedStatus,roundCount,scoreAttempt]);

  const inPortalRoom = Boolean(activePortalMeeting);
  useEffect(() => {
    let disposed = false;
    let timer=0;
    let fetching=false;
    const watching=workspaceTab==="Interviews" && !inPortalRoom;
    const refresh=()=>{ if(!document.hidden && watching) void loadCandidateMeetings(false); };
    const loadCandidateMeetings = async (initial:boolean) => {
      if(fetching || disposed) return;
      window.clearTimeout(timer);
      fetching=true;
      if(initial) setIsMeetingsLoading(true);
      let delay=15000;
      try {
        const items = await fetchCandidateInterviews(interviewApplicationId);
        if (!disposed) {
          setCandidateMeetings(items);
          setMeetingsError(false);
          if(items.some(m=>m.zoomAccess==="waiting" || m.zoomAccess==="open")) delay=4000;
        }
      } catch {
        if (!disposed) {
          setCandidateMeetings([]);
          setMeetingsError(true);
        }
      } finally {
        fetching=false;
        if (!disposed) {
          setIsMeetingsLoading(false);
          if(watching) timer=window.setTimeout(refresh,delay);
        }
      }
    };
    void loadCandidateMeetings(true);
    document.addEventListener("visibilitychange",refresh);
    return () => {
      disposed=true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange",refresh);
    };
  }, [interviewApplicationId,meetingsAttempt,workspaceTab,inPortalRoom]);

  const openCandidatePortalRoom = async (meeting: InterviewMeeting) => {
    try {
      // Candidate enters a waiting room first. TR host starts the live room and gets AI prompts.
      setPortalTalkingPoints([]);
      setActivePortalMeeting(meeting);
    } catch {
      toast.error("Unable to open interview room. Please try again.");
    }
  };

  const closeCandidatePortalRoom = async () => {
    setActivePortalMeeting(null);
    setPortalTalkingPoints([]);
    try {
      const items = await fetchCandidateInterviews(interviewApplicationId);
      setCandidateMeetings(items);
    } catch {
      // Keep current view if refresh fails.
    }
  };

  useEffect(() => {
    if (!activePortalMeeting) {
      return;
    }

    let disposed = false;
    const intervalId = window.setTimeout(async () => {
      try {
        const items = await fetchCandidateInterviews(interviewApplicationId);
        if (disposed) {
          return;
        }
        setCandidateMeetings(items);
        const latest = items.find((item) => item.id === activePortalMeeting.id);
        if (!latest || ["completed","cancelled"].includes(latest.meetingStatus ?? "")) {
          setActivePortalMeeting(null);
          if(document.fullscreenElement) void document.exitFullscreen().catch(()=>undefined);
          toast.info("This interview room has closed.");
        } else {
          setActivePortalMeeting(latest);
        }
      } catch {
        if (!disposed) {setMeetingsError(true);setActivePortalMeeting({...activePortalMeeting});}
      }
    }, 4000);

    return () => {
      disposed = true;
      window.clearTimeout(intervalId);
    };
  }, [activePortalMeeting, interviewApplicationId]);

  const resetPreflightChecks = () => {
    setPreflightChecks({ camera: false, microphone: false, environment: false });
    setPreflightStatus({
      camera: "idle",
      microphone: "idle",
      environment: "idle",
    });
    setPreflightMessages({
      camera: "",
      microphone: "",
      environment: "",
    });
  };

  const startRoundAssessment = (roundIndex: number) => {
    if (!selectedJob || selectedJob.status !== "selected") {
      toast.info("This application is currently under review. Interview unlocks after HR selection.");
      return;
    }

    const isRoundActive = roundIndex === completedRoundsCount && processingRoundIndex === null;
    if (!isRoundActive) {
      toast.info("This round is not active yet.");
      return;
    }

    setPendingLaunchRoundIndex(roundIndex);
    resetPreflightChecks();
    setIsPreflightOpen(true);
  };

  const launchInterviewAfterChecks = async () => {
    if (!selectedJob || !actualJob) {
      return;
    }
    if (isAnyPreflightChecking) {
      toast.info("A checklist check is still running. Please wait.");
      return;
    }

    if (!allPreflightChecksDone) {
      toast.error("Please complete all checks before continuing.");
      return;
    }

    const index = pendingLaunchRoundIndex ?? completedRoundsCount;
    setIsLoadingRound(true);
    setIsPreflightOpen(false);
    try {
      const prepared = await loadRoundQuestions(actualJob.id, currentJobRounds[index], selectedJob.id);
      if (!prepared.questions?.length || (currentJobRounds[index].toLowerCase().includes("coding") && !prepared.codingTicket)) {
        throw new Error("Missing assessment questions");
      }
      codingTicket.current = prepared.codingTicket ?? "";
      setRoundDeadline(Date.now() + prepared.remainingSeconds * 1000);
      codingDrafts.current = {};
      setDynamicQuestionsByRound(previous => ({...previous, [index]: prepared.questions as InterviewQuestion[]}));
      setIsReadyToStart(true);
    } catch (err) {
      const detail = isAxiosError(err) ? err.response?.data?.detail : undefined;
      toast.error(typeof detail === "string" ? detail : "Could not load this round. Please try again.");
      setIsPreflightOpen(true);
    } finally {
      setIsLoadingRound(false);
    }
  };

  // Called directly from the Start Exam button so browser permissions stay user-initiated.
  const startExamPortal = async () => {
    if (isConnecting) return;
    setIsConnecting(true);
    try {
      const { stream, audioContext } = await openTestDevices();
      setProctorStream(stream);
      setProctorAudioContext(audioContext);
      setHasEnteredFullscreen(true);
      setIsReadyToStart(false);
      proceedToExam();
    } catch (error) {
      setHasEnteredFullscreen(false);
      setProctorStream(null);
      setProctorAudioContext(null);
      toast.error(error instanceof Error ? error.message : "Camera, microphone, or fullscreen setup failed.");
    } finally {setIsConnecting(false);}
  };

  // Helper to proceed to exam after fullscreen
  const proceedToExam = () => {
    const targetRound = pendingLaunchRoundIndex ?? completedRoundsCount;
    autoSubmittedRef.current = false;
    setExamChecksReady(false);
    setIsExamWarningOpen(false);
    setIsInInterview(true);
    setCurrentRound(targetRound);
    setSelectedAnswersByRound((prev) => ({
      ...prev,
      [targetRound]: prev[targetRound] ?? [],
    }));
    setReportCard(null);
    setIsCompleted(false);
  };

  const setPreflightCheckResult = (
    key: PreflightCheckKey,
    passed: boolean,
    message: string,
    state: PreflightCheckState,
  ) => {
    setPreflightChecks((prev) => ({
      ...prev,
      [key]: passed,
    }));
    setPreflightStatus((prev) => ({
      ...prev,
      [key]: state,
    }));
    setPreflightMessages((prev) => ({
      ...prev,
      [key]: message,
    }));
  };

  const pendingChecks = useRef(new Set<AbortController>());
  useEffect(() => {
    const checks = pendingChecks.current;
    return () => {
      checks.forEach(check => check.abort());
      checks.clear();
    };
  }, [isPreflightOpen]);

  const runPreflightCheck = async (key: PreflightCheckKey) => {
    setPreflightStatus((prev) => ({
      ...prev,
      [key]: "checking",
    }));
    setPreflightMessages((prev) => ({
      ...prev,
      [key]: key === "microphone" ? "Speak now to test your microphone…" : "Checking…",
    }));

    if (key === "environment") {
      const confirmed = await confirm({
        title: "Environment check",
        description:
          "Confirm that you are in a quiet environment with no distractions.",
        confirmLabel: "Yes, I’m ready",
        cancelLabel: "Not yet",
        tone: "primary",
      });
      if (confirmed) {
        setPreflightCheckResult("environment", true, "Environment confirmed.", "passed");
      } else {
        setPreflightCheckResult("environment", false, "Please confirm a quiet environment to proceed.", "failed");
      }
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setPreflightCheckResult(key, false, "Media device access is not supported in this browser.", "failed");
      return;
    }

    const controller = new AbortController();
    pendingChecks.current.add(controller);
    try {
      await checkDevice(key, controller.signal);
      if (!controller.signal.aborted) {
        setPreflightCheckResult(key, true, key === "camera" ? "Camera check passed. Live video received." : "Microphone check passed. Sound detected.", "passed");
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const device = key === "camera" ? "camera" : "microphone";
      const name = error instanceof DOMException ? error.name : "";
      let message = error instanceof Error ? error.message : "Device unavailable.";
      if (name === "NotAllowedError") message = `Allow access to your ${device} in browser settings and retry.`;
      if (name === "NotFoundError") message = `No ${device} found. Connect one and retry.`;
      if (name === "NotReadableError") message = `Close other apps using your ${device} and retry.`;
      setPreflightCheckResult(key, false, message, "failed");
    } finally {
      controller.abort();
      pendingChecks.current.delete(controller);
    }
  };

  const handleSelectAnswer = (questionIndex: number, optionIndex: number) => {
    setSelectedAnswersByRound((prev) => {
      const roundAnswers = [...(prev[currentRound] ?? [])];
      roundAnswers[questionIndex] = optionIndex;
      return {
        ...prev,
        [currentRound]: roundAnswers,
      };
    });
  };

  const submitCurrentRound = async (forced = false) => {
    if (submissionLock.current || !actualJob || !selectedJob) return;
    const coding = Boolean(codingTicket.current);
    const answers = selectedAnswersByRound[currentRound] ?? [];
    if (!forced && !coding && currentRoundQuestions.some((_, i) => answers[i] === undefined)) {
      toast.error("Please answer each question before submitting.");
      return;
    }
    submissionLock.current = true;
    setSubmitting(true);
    try {
      const saved = await submitRoundScore({candidateId:selectedJob.id,jobId:actualJob.id,roundName:currentJobRounds[currentRound],
        roundIndex:currentRound, answers:coding ? undefined : answers,
        ...(coding?{codingTicket:codingTicket.current,solutions:codingDrafts.current}:{})});
      const scores = [...roundScores.filter(r=>r.roundIndex!==currentRound),saved].sort((a,b)=>a.roundIndex-b.roundIndex);
      setRoundScores(scores);
      setCompletedRoundsCount(currentRound+1);
      setIsInInterview(false);
      setProctorStream(null);
      setProctorAudioContext(null);
      autoSubmittedRef.current = true;
      if (document.fullscreenElement) void document.exitFullscreen().catch(()=>undefined);
      if (currentRound+1 >= currentJobRounds.length) {
        const rows=scores.map(r=>({roundName:r.roundName,correct:r.correctAnswers,total:r.totalQuestions}));
        const totalCorrect=rows.reduce((sum,r)=>sum+r.correct,0);
        const totalQuestions=rows.reduce((sum,r)=>sum+r.total,0);
        const report={candidateName:selectedJob.candidateName,jobRole:selectedJob.jobRole,completedAt:saved.completedAt,
          totalCorrect,totalQuestions,percentage:Math.round(100*totalCorrect/Math.max(1,totalQuestions)),roundScores:rows};
        setReportCard(report);
        setIsCompleted(true);
        setResumes(prev=>prev.map(item=>item.id===selectedJob.id?{...item,results:report}:item));
      } else setWorkspaceTab("Assessments");
      toast.success("Round submitted. Your score has been saved.");
    } catch {
      toast.error("Your score could not be saved. Your answers are still here. Please retry submission.");
    } finally {
      submissionLock.current=false;
      setSubmitting(false);
    }
  };
  useEffect(() => { autoSubmitRoundRef.current = () => { void submitCurrentRound(true); }; });

  useEffect(() => {
    if (!isInInterview || !examChecksReady) {
      return;
    }

    const onFullscreenChange = () => {
      if (document.fullscreenElement) {
        setHasEnteredFullscreen(true);
        return;
      }

      if (hasEnteredFullscreen && !autoSubmittedRef.current) {
        autoSubmittedRef.current = true;
        autoSubmitRoundRef.current("fullscreen-exit");
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden && !autoSubmittedRef.current) {
        autoSubmittedRef.current = true;
        if (document.fullscreenElement) {
          void document.exitFullscreen();
        }
        autoSubmitRoundRef.current("tab-switch");
      }
    };

    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("visibilitychange", onVisibilityChange);
    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };
    document.addEventListener("contextmenu", onContextMenu);

    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      document.removeEventListener("contextmenu", onContextMenu);
    };
  }, [isInInterview, hasEnteredFullscreen, examChecksReady]);

  const backToDashboard = () => {
    setIsInInterview(false);
    setHasEnteredFullscreen(false);
    autoSubmittedRef.current = false;
    setIsCompleted(false);
    setCurrentRound(0);
    setSelectedAnswersByRound({});
    setReportCard(null);
    setWorkspaceTab("Applications");
    retryScores(n=>n+1);
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    }
    toast.info("Returned to dashboard.");
  };

  const downloadReportCard = () => {
    if (!reportCard) {
      toast.error("Report card is not ready yet.");
      return;
    }

    const lines = [
      "Recruitment Automation - Interview Report Card",
      "",
      `Candidate Name: ${reportCard.candidateName}`,
      `Job Role: ${reportCard.jobRole}`,
      `Completed At: ${new Date(reportCard.completedAt).toLocaleString()}`,
      "",
      `Total Score: ${reportCard.totalCorrect}/${reportCard.totalQuestions}`,
      `Percentage: ${reportCard.percentage}%`,
      "",
      "Round-wise Scores:",
      ...reportCard.roundScores.map(
        (round, index) => `${index + 1}. ${round.roundName}: ${round.correct}/${round.total}`,
      ),
    ];

    const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
    const fileUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = fileUrl;
    anchor.download = `report-card-${reportCard.candidateName.toLowerCase().replace(/\s+/g, "-")}.txt`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(fileUrl);

    toast.success("Report card downloaded.");
  };

  const handleWarningTriggered = useCallback((count: number, reason: string = "Multiple people detected in camera frame!") => {
    toast.error(`Proctoring Warning (${count}/3): ${reason}`, { autoClose: 5000, theme: "colored" });
  }, []);

  const handleProctorAutoSubmit = useCallback(() => {
    autoSubmitRoundRef.current("proctor-violation");
  }, []);
  const handleProctorSetupStatus = useCallback((state: "ready" | "error", message?: string) => {
    if (state === "ready" && document.fullscreenElement && !document.hidden) {
      setExamChecksReady(true);
      return;
    }
    if (state === "ready") message = "Stay in fullscreen during setup. Please start again.";
    setExamChecksReady(false);
    toast.error(message || "Camera, microphone, or video checks stopped. Please restart the exam.");
    setIsInInterview(false);
    setHasEnteredFullscreen(false);
    setProctorStream(null);
    setProctorAudioContext(null);
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
  }, []);

  return (
    <>
    {confirmDialog}
    <motion.div
      key="candidate-dashboard"
      className={isInInterview || isCompleted ? "portal-canvas relative min-h-screen px-4 py-6 sm:px-6 lg:px-10" : "cw-shell"}
      initial={reducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.2 }}
    >
      <div className={isInInterview || isCompleted ? "relative mx-auto max-w-screen-2xl" : undefined}>
        {/* Waiting window before exam starts */}
        {(isLoadingRound || isReadyToStart) && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
            <div className="rounded-2xl bg-white px-8 py-10 shadow-xl flex flex-col items-center">
              <Clock3 className="mb-4 size-12 text-indigo-600 animate-pulse" />
              <h2 className="text-2xl font-bold mb-2 text-slate-900">Your test will start soon</h2>
              {isLoadingRound && <p role="status">Loading your saved assessment…</p>}
              {isReadyToStart && (
                <>
                  <p className="mb-4 text-lg text-slate-700">Click below to start your exam in fullscreen mode.</p>
                  <button
                    disabled={isConnecting} onClick={startExamPortal}
                    className="mt-4 px-6 py-3 bg-indigo-600 text-white rounded-lg text-lg font-semibold shadow hover:bg-indigo-700 transition"
                  >
                    Start Exam
                  </button>
                </>
              )}
            </div>
          </div>
        )}
        {isInInterview ? (
          <div className="fixed inset-0 z-[100] flex flex-col bg-slate-50">
            <div className="flex items-center justify-between gap-2 border-b bg-white px-4 py-1.5">
              <strong className="text-sm text-slate-800">HireFlow</strong>
              <Suspense fallback={null}><ProctoringOverlay
                stream={proctorStream}
                audioContext={proctorAudioContext}
                onWarningTriggered={handleWarningTriggered}
                onAutoSubmit={handleProctorAutoSubmit}
                onSetupStatus={handleProctorSetupStatus}
                detectNoise
              /></Suspense>
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              {!examChecksReady ? <div className="cw-panel m-4" role="status"><h2>Starting your assessment</h2><p>Checking the live camera and microphone…</p></div> : <ExamPortal
                currentRound={currentRound}
                questions={currentRoundQuestions}
                selectedAnswers={selectedAnswersByRound[currentRound] ?? []}
                onSelectAnswer={handleSelectAnswer}
                deadline={roundDeadline} submitting={submitting} onSubmitRound={()=>void submitCurrentRound()} onTimeout={()=>void submitCurrentRound(true)}
                onCodingDraft={drafts=>{codingDrafts.current=drafts;}}
                candidateName={selectedJob?.candidateName ?? selectedInterviewJob?.candidateName ?? "Candidate"}
                jobRole={selectedJob?.jobRole ?? selectedInterviewJob?.jobRole ?? "Role"}
                currentJobRounds={currentJobRounds}
              />}
            </div>
          </div>
        ) : (
          <>
      {!isCompleted ? (
        <CandidateWorkspace applications={appliedJobs} selected={selectedJob} role={actualJob} tab={workspaceTab}
          onSelect={handleSelectJob} onTab={setWorkspaceTab} onLogout={onLogout}
          rounds={currentJobRounds} scores={roundScores} completed={completedRoundsCount} processing={processingRoundIndex}
          loading={isLoadingRoundScores} scoreError={scoreError} onRetry={()=>retryScores(n=>n+1)} onStart={startRoundAssessment}
          screening={selectedJob && <Suspense fallback={<p className="cw-panel" role="status">Loading screening tests…</p>}><CandidateScreening key={selectedJob.id} candidateId={selectedJob.id} jobTitle={selectedJob.jobRole}/></Suspense>}
          interviews={<CandidateInterviews key={interviewApplicationId} candidateId={interviewApplicationId} meetings={candidateMeetings.filter(m=>m.candidateId===interviewApplicationId)}
            error={meetingsError} onRetry={()=>retryMeetings(n=>n+1)} loading={isMeetingsLoading} onEnter={openCandidatePortalRoom}/>}
        />
      ) : (
        <><TopBar roleLabel="Candidate workspace" onLogout={onLogout}/>
        <CompletionPage reportCard={reportCard} onDownloadReportCard={downloadReportCard} onBackToDashboard={backToDashboard} /></>
      )}

      {activePortalMeeting ? (
        <PortalInterviewRoom
          meeting={activePortalMeeting}
          participantType="candidate"
          talkingPoints={portalTalkingPoints}
          onClose={() => {
            void closeCandidatePortalRoom();
          }}
          onFullscreenWarning={() => {
            void reportInterviewWarning(activePortalMeeting.id, {
              actor: "candidate",
              reason: "fullscreen-exit",
            });
          }}
        />
      ) : null}

      <Dialog open={isExamWarningOpen} onOpenChange={setIsExamWarningOpen}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] border-red-200 bg-white text-slate-900 sm:w-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-slate-900">
              <AlertTriangle className="size-5 text-red-600" /> Exam Security Warning
            </DialogTitle>
            <DialogDescription>
              The exam will open in fullscreen mode. If you exit fullscreen or switch tabs, only your current round will be submitted automatically.
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            Right-click is disabled and exam activity is monitored throughout the assessment.
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              className="border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              onClick={() => setIsExamWarningOpen(false)}
            >
              Cancel
            </Button>
            <Button className="bg-slate-900 text-white hover:bg-slate-800" onClick={startExamPortal}>
              I Understand, Start Exam
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isPreflightOpen} onOpenChange={(open) => !isConnecting && !isLoadingRound && setIsPreflightOpen(open)}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] border-slate-200 bg-white text-slate-900 sm:w-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-slate-900">
              <Video className="size-5 text-slate-700" /> Pre-Interview Checklist
            </DialogTitle>
            <DialogDescription>
              Complete these checks before starting your AI interview round.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => void runPreflightCheck("camera")}
              disabled={isConnecting || isLoadingRound || preflightStatus.camera === "checking"}
              className={`w-full rounded-lg border px-3 py-2 text-left text-sm transition ${
                preflightStatus.camera === "passed"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : preflightStatus.camera === "failed"
                    ? "border-red-200 bg-red-50 text-red-700"
                    : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
              }`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2"><Video className="size-4" /> Camera Check</span>
                {preflightStatus.camera === "checking" ? <Loader2 className="size-4 animate-spin text-slate-500" /> : null}
                {preflightStatus.camera === "passed" ? <CheckCircle2 className="size-4 text-emerald-600" /> : null}
                {preflightStatus.camera === "failed" ? <AlertTriangle className="size-4 text-red-600" /> : null}
              </span>
              {preflightMessages.camera ? (
                <span className="mt-1 block text-xs opacity-90">{preflightMessages.camera}</span>
              ) : null}
            </button>

            <button
              type="button"
              onClick={() => void runPreflightCheck("microphone")}
              disabled={isConnecting || isLoadingRound || preflightStatus.microphone === "checking"}
              className={`w-full rounded-lg border px-3 py-2 text-left text-sm transition ${
                preflightStatus.microphone === "passed"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : preflightStatus.microphone === "failed"
                    ? "border-red-200 bg-red-50 text-red-700"
                    : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
              }`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2"><Mic className="size-4" /> Microphone Check</span>
                {preflightStatus.microphone === "checking" ? <Loader2 className="size-4 animate-spin text-slate-500" /> : null}
                {preflightStatus.microphone === "passed" ? <CheckCircle2 className="size-4 text-emerald-600" /> : null}
                {preflightStatus.microphone === "failed" ? <AlertTriangle className="size-4 text-red-600" /> : null}
              </span>
              {preflightMessages.microphone ? (
                <span className="mt-1 block text-xs opacity-90">{preflightMessages.microphone}</span>
              ) : null}
            </button>

            <button
              type="button"
              onClick={() => void runPreflightCheck("environment")}
              disabled={isConnecting || isLoadingRound || preflightStatus.environment === "checking"}
              className={`w-full rounded-lg border px-3 py-2 text-left text-sm transition ${
                preflightStatus.environment === "passed"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : preflightStatus.environment === "failed"
                    ? "border-red-200 bg-red-50 text-red-700"
                    : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
              }`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2"><Target className="size-4" /> Quiet Environment</span>
                {preflightStatus.environment === "checking" ? <Loader2 className="size-4 animate-spin text-slate-500" /> : null}
                {preflightStatus.environment === "passed" ? <CheckCircle2 className="size-4 text-emerald-600" /> : null}
                {preflightStatus.environment === "failed" ? <AlertTriangle className="size-4 text-red-600" /> : null}
              </span>
              {preflightMessages.environment ? (
                <span className="mt-1 block text-xs opacity-90">{preflightMessages.environment}</span>
              ) : null}
            </button>
          </div>

          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            You cannot pause once started.
          </p>

          <DialogFooter>
            <Button
              variant="outline"
              className="border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              onClick={() => setIsPreflightOpen(false)}
              disabled={isConnecting || isLoadingRound}
            >
              Cancel
            </Button>
            <Button
              className="bg-slate-900 text-white hover:bg-slate-800"
              onClick={launchInterviewAfterChecks}
              disabled={isConnecting || isLoadingRound || isAnyPreflightChecking}
            >
              I am ready
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
          </>
        )}
      </div>
    </motion.div>
    </>
  );
}

function ExamPortal({
  deadline,
  submitting,
  onTimeout,
  onCodingDraft,
  currentRound,
  questions,
  selectedAnswers,
  onSelectAnswer,
  onSubmitRound,
  candidateName,
  jobRole,
  currentJobRounds,
}: {
  deadline: number;
  submitting:boolean;
  onTimeout:()=>void;
  onCodingDraft:(drafts:Record<string,CodingSolution>)=>void;
  currentRound: number;
  questions: InterviewQuestion[];
  selectedAnswers: number[];
  onSelectAnswer: (questionIndex: number, optionIndex: number) => void;
  onSubmitRound: () => void;
  candidateName: string;
  jobRole: string;
  currentJobRounds: (string | { name?: string })[];
}) {
  const roundName = typeof currentJobRounds[currentRound] === 'string'
    ? (currentJobRounds[currentRound] as string)
    : (currentJobRounds[currentRound] as { name?: string }).name ?? `Round ${currentRound + 1}`;

  const isCodingRound = roundName?.toLowerCase().includes("coding");

  // The server preserves the original deadline across reloads and device checks.
  const [timeRemaining, setTimeRemaining] = useState(() => Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
  const progress = ((currentRound + 1) / currentJobRounds.length) * 100;
  const answeredCount = selectedAnswers.filter((ans) => ans !== undefined).length;

  useEffect(() => {
    const tick = () => setTimeRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [deadline]);

  const expired = useRef(false);
  useEffect(()=>{if(timeRemaining===0 && !expired.current){expired.current=true;onTimeout();}},[timeRemaining,onTimeout]);

  if (isCodingRound) {
    return (
      <div className="h-full bg-white">
        <Suspense fallback={<div className="portal-canvas grid place-items-center">Opening assessment…</div>}><CodingAssessment
          questions={questions as unknown as CodingQuestion[]} roundName={roundName} seconds={timeRemaining}
          onComplete={onSubmitRound} onDraft={onCodingDraft} submitting={submitting}
        /></Suspense>
      </div>
    );
  }

  const minutes = String(Math.floor(timeRemaining / 60)).padStart(2, "0");
  const seconds = String(timeRemaining % 60).padStart(2, "0");

  return (
    <div className="mx-auto w-full max-w-5xl">
      <div className="sticky top-3 z-20 mb-8 rounded-3xl border border-slate-200 bg-white/95 p-6 shadow-[0_20px_50px_rgba(15,23,42,0.10)] backdrop-blur sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1">
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-emerald-700">Assessment Portal</p>
            <div className="mt-3 space-y-1">
              <p className="text-2xl font-bold text-slate-900">{candidateName}</p>
              <p className="text-sm font-medium text-slate-600">{jobRole}</p>
              <p className="text-sm font-semibold text-slate-800">{roundName}</p>
            </div>
          </div>
          <div className="flex flex-col items-end gap-3">
            <Badge className="border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
              Round {currentRound + 1} of {currentJobRounds.length}
            </Badge>
            <Badge className="border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700">
              <Clock3 className="mr-1 size-3" /> {minutes}:{seconds} Remaining
            </Badge>
            <div className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs">
              <p className="text-slate-600"><span className="font-semibold text-slate-900">{answeredCount}/{questions.length}</span> Answered</p>
            </div>
          </div>
        </div>
        <div className="mt-6">
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">Round Progress</p>
            <p className="text-xs font-medium text-emerald-700">{Math.round(progress)}%</p>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-emerald-600 to-emerald-500"
              initial={{ width: 0 }}
              animate={{ width: `${Math.max(0, Math.min(progress, 100))}%` }}
              transition={{ duration: 0.35, ease: "easeOut" }}
            />
          </div>
        </div>
      </div>

      <InterviewRounds
        key={`round-${currentRound}`}
        lastRound={currentRound===currentJobRounds.length-1} submitting={submitting}
        questions={questions}
        selectedAnswers={selectedAnswers}
        onSelectAnswer={onSelectAnswer}
        onSubmitRound={onSubmitRound}
      />
    </div>
  );
}

function InterviewRounds({
  lastRound, submitting,
  questions,
  selectedAnswers,
  onSelectAnswer,
  onSubmitRound,
}: {
  lastRound:boolean;
  submitting:boolean;
  questions: InterviewQuestion[];
  selectedAnswers: number[];
  onSelectAnswer: (questionIndex: number, optionIndex: number) => void;
  onSubmitRound: () => void;
}) {
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const allAnswered = questions.every((_, idx) => selectedAnswers[idx] !== undefined);
  const unansweredCount = questions.length - selectedAnswers.filter((answer) => answer !== undefined).length;
  const currentQuestion = questions[currentQuestionIndex];
  const isCurrentAnswered = selectedAnswers[currentQuestionIndex] !== undefined;
  const isLastQuestion = currentQuestionIndex === questions.length - 1;

  const moveToNextQuestion = () => {
    if (!isCurrentAnswered) {
      toast.error("Please answer this question before moving to the next one.");
      return;
    }

    if (!isLastQuestion) {
      setCurrentQuestionIndex((prev) => prev + 1);
    }
  };

  const moveToPreviousQuestion = () => {
    setCurrentQuestionIndex((prev) => Math.max(0, prev - 1));
  };

  if (!currentQuestion) {
    return null;
  }

  return (
    <div className="space-y-3 pb-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-[0.15em] text-slate-500">Question {currentQuestionIndex + 1} of {questions.length}</p>
          <p className="text-xs text-slate-600">
            {unansweredCount === 0 ? "All questions answered" : `${unansweredCount} unanswered`}
          </p>
        </div>
      </div>

      <motion.div
        key={currentQuestion.id}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="mx-auto w-full max-w-4xl rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition-all duration-300 hover:border-slate-300"
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div className="flex-1">
            <p className="text-sm font-bold leading-relaxed text-slate-900">
              <span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-emerald-50 text-xs font-semibold text-emerald-700">Q{currentQuestionIndex + 1}</span>
              {currentQuestion.question}
            </p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-2.5">
          {currentQuestion.options.map((option, optionIndex) => {
            const isSelected = selectedAnswers[currentQuestionIndex] === optionIndex;

            return (
              <motion.button
                key={option}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => onSelectAnswer(currentQuestionIndex, optionIndex)}
                className={`relative cursor-pointer rounded-xl border px-4 py-3.5 text-left text-sm font-medium transition-all duration-200 ${
                  isSelected
                    ? "border-2 border-emerald-500 bg-emerald-50 text-emerald-900 shadow-sm"
                    : "border-slate-200 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-50"
                }`}
              >
                <span className="flex items-center gap-3">
                  <span className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-xs font-semibold ${
                    isSelected ? "bg-emerald-600 text-white" : "border border-current"
                  }`}>
                    {String.fromCharCode(65 + optionIndex)}
                  </span>
                  {option}
                </span>
              </motion.button>
            );
          })}
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.3 }}
        className="sticky bottom-3 z-10 mx-auto w-full max-w-4xl rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-sm backdrop-blur"
      >
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            variant="ghost"
            onClick={moveToPreviousQuestion}
            disabled={currentQuestionIndex === 0}
            className="border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
          >
            Previous Question
          </Button>

          {!isLastQuestion ? (
            <Button
              onClick={moveToNextQuestion}
              disabled={!isCurrentAnswered}
              className={`sm:ml-auto ${
                isCurrentAnswered
                  ? "bg-emerald-600 text-white hover:bg-emerald-700"
                  : "cursor-not-allowed border border-slate-200 bg-slate-100 text-slate-400"
              }`}
            >
              Next Question
            </Button>
          ) : (
            <Button
              disabled={submitting || !allAnswered || !isCurrentAnswered}
              onClick={() => onSubmitRound()}
              className={`sm:ml-auto ${
                allAnswered && isCurrentAnswered
                  ? "bg-emerald-600 text-white hover:bg-emerald-700"
                  : "cursor-not-allowed border border-slate-200 bg-slate-100 text-slate-400"
              }`}
            >
              {submitting ? "Saving…" : lastRound ? "Finish assessment" : "Submit Round and Continue"}
            </Button>
          )}
        </div>
        {!isCurrentAnswered ? <p className="mt-2 text-xs text-slate-500">Answer the current question to continue.</p> : null}
      </motion.div>
    </div>
  );
}

function CompletionPage({
  reportCard,
  onDownloadReportCard,
  onBackToDashboard,
}: {
  reportCard: ReportCardData | null;
  onDownloadReportCard: () => void;
  onBackToDashboard: () => void;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      className="mx-auto mt-10 max-w-2xl"
    >
      <Card className="border-slate-200 bg-white text-center shadow-[0_20px_50px_rgba(15,23,42,0.10)]">
        <CardHeader>
          <div className="mx-auto mb-2 flex size-14 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-emerald-600">
            <CheckCircle2 className="size-7" />
          </div>
          <CardTitle>Interview Completed Successfully</CardTitle>
          <CardDescription>
            Your assessment is complete. You can download the report card with round-wise scores.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {reportCard ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-left">
              <p className="text-xs uppercase tracking-wide text-slate-500 font-medium">Final Score - {reportCard.jobRole.toLowerCase()}</p>
              <p className="mt-1 text-2xl font-semibold text-emerald-700 capitalize">
                {reportCard.totalCorrect}/{reportCard.totalQuestions} ({reportCard.percentage}%)
              </p>
              <div className="mt-3 space-y-1 text-sm text-slate-700">
                {reportCard.roundScores.map((round) => (
                  <p key={round.roundName} className="capitalize">
                    {round.roundName.toLowerCase()}: {round.correct}/{round.total}
                  </p>
                ))}
              </div>
            </div>
          ) : null}

          <div className="flex flex-col gap-3 sm:flex-row">
            <Button className="flex-1 bg-slate-900 text-white hover:bg-slate-800" onClick={onDownloadReportCard}>
              <FileDown className="mr-2 size-4" /> Download Report Card
            </Button>
            <Button className="flex-1 border border-slate-300 bg-white text-slate-700 hover:bg-slate-50" onClick={onBackToDashboard}>
              Back to Dashboard
            </Button>
          </div>
        </CardContent>
      </Card>
    </motion.div>
  );
}

function TopBar({ roleLabel, onLogout }: { roleLabel: string; onLogout: () => void }) {
  return (
    <header className="portal-masthead">
      <div><span className="portal-brand"><DeskMark/> HireFlow</span><h1 className="portal-title">{roleLabel}</h1></div>
      <button className="paper-button" onClick={onLogout}>Sign out</button>
    </header>
  );
}

export default App;
