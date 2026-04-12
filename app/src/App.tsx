import { useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { ThemeProvider } from "next-themes";
import { AnimatePresence, motion } from "framer-motion";
import { ToastContainer } from "react-toastify";
import { toast } from "react-toastify";
import { AlertTriangle, Briefcase, CheckCircle2, Clock3, Code2, FileDown, Loader2, Mic, Sparkles, Target, Video } from "lucide-react";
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
import LoginScreen from "@/components/auth/LoginScreen";
import JobApplicationForm from "@/components/auth/JobApplicationForm";
import HRDashboard from "@/components/hr/HRDashboard";
import ProctoringOverlay from "@/components/proctoring/ProctoringOverlay";
import PortalInterviewRoom from "@/components/common/PortalInterviewRoom";
import { INTERVIEW_ROUNDS } from "@/data/recruitment";
import CodingAssessment from "@/components/CodingAssessment";
import { fetchCandidateInterviews, fetchCandidates, fetchJobs, loginWithCredentials, reportInterviewWarning, saveCandidates, saveInterviewAnalytics, candidateLogin, getCandidateToken, clearCandidateTokens, verifyCandidateToken, setAuthToken, generateInterviewQuestions, submitRoundScore, getCandidateRoundScores } from "@/lib/api";
import type { InterviewMeeting, JobPosting, ResumeCandidate, Role } from "@/types/recruitment";
import "react-toastify/dist/ReactToastify.css";
import "./App.css";

type InterviewQuestion = {
  id: string;
  question: string;
  options: string[];
  correctOptionIndex: number;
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

const HR_SESSION_STORAGE_KEY = "hireos-hr-session";



function App() {
  const applySlug = new URLSearchParams(window.location.search).get("apply");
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
  const syncWarningShownRef = useRef(false);

  useEffect(() => {
    if (applySlug) return;
    if (getCandidateToken()) return;

    const raw = localStorage.getItem(HR_SESSION_STORAGE_KEY);
    if (!raw) return;

    try {
      const parsed = JSON.parse(raw) as { role?: Role; username?: string };
      if (parsed.role === "hr") {
        setRole("hr");
        setIsAuthenticated(true);
        if (parsed.username) {
          setUsername(parsed.username);
        }
      }
    } catch {
      localStorage.removeItem(HR_SESSION_STORAGE_KEY);
    }
  }, [applySlug]);

  // Check for existing candidate token on app load
  useEffect(() => {
    const checkCandidateToken = async () => {
      if (applySlug) return; // Skip if on application page

      const token = getCandidateToken();
      if (!token) return;

      try {
        // Set the token in the API client first
        setAuthToken(token);
        
        // Verify token is still valid
        const verification = await verifyCandidateToken(token);
        if (verification.valid) {
          setCandidateId(verification.candidateId);
          setRole("candidate");
          setIsAuthenticated(true);
        } else {
          // Token is invalid, clear it
          clearCandidateTokens();
        }
      } catch {
        // Token verification failed, clear it
        clearCandidateTokens();
      }
    };

    checkCandidateToken();
  }, [applySlug]);

  useEffect(() => {
    if (applySlug) {
      setIsHydratingFromBackend(false);
      return;
    }

    let isDisposed = false;

    const loadBackendData = async () => {
      try {
        const [remoteCandidates, remoteJobs] = await Promise.all([fetchCandidates(), fetchJobs()]);
        if (isDisposed) {
          return;
        }

        setResumeData(remoteCandidates);
        setJobPostings(remoteJobs);
        setBackendConnected(true);
        syncWarningShownRef.current = false;
      } catch {
        if (!isDisposed) {
          setBackendConnected(false);
          setResumeData([]);
          setJobPostings([]);
          if (!syncWarningShownRef.current) {
            toast.info("Backend is not reachable. No applications to display until backend is available.");
            syncWarningShownRef.current = true;
          }
        }
      } finally {
        if (!isDisposed) {
          setIsHydratingFromBackend(false);
        }
      }
    };

    void loadBackendData();

    return () => {
      isDisposed = true;
    };
  }, [applySlug]);

  useEffect(() => {
    if (applySlug) {
      return;
    }

    if (isHydratingFromBackend || !backendConnected) {
      return;
    }

    const timer = window.setTimeout(() => {
      void saveCandidates(resumeData).catch(() => {
        setBackendConnected(false);
        if (!syncWarningShownRef.current) {
          toast.warning("Lost connection to backend. Updates will not sync until reconnection.");
          syncWarningShownRef.current = true;
        }
      });
    }, 300);

    return () => window.clearTimeout(timer);
  }, [applySlug, resumeData, isHydratingFromBackend, backendConnected]);

  const onLogin = async (role: "hr" | "candidate") => {
    const normalizedUsername = username.trim().toLowerCase();
    const normalizedPassword = password.trim();

    if (!normalizedUsername || !normalizedPassword) {
      setLoginError("Enter username and password.");
      return;
    }

    setIsLoginLoading(true);

    try {
      if (role === "hr") {
        // HR Login
        const response = await loginWithCredentials(normalizedUsername, normalizedPassword);
        if (!response.authenticated) {
          setLoginError(response.message);
          return;
        }

        try {
          const [remoteCandidates, remoteJobs] = await Promise.all([
            fetchCandidates(),
            fetchJobs(),
          ]);
          setResumeData(remoteCandidates);
          setJobPostings(remoteJobs);
          setBackendConnected(true);
        } catch {
          setBackendConnected(false);
        }

        setRole(response.role);
        setLoginError("");
        setIsAuthenticated(true);
        localStorage.setItem(
          HR_SESSION_STORAGE_KEY,
          JSON.stringify({ role: "hr", username: normalizedUsername }),
        );
      } else {
        // Candidate Login
        try {
          const tokenResponse = await candidateLogin(normalizedUsername, normalizedPassword);
          
          // Verify token and get candidate info
          const verifyResponse = await verifyCandidateToken(tokenResponse.access_token);
          
          setCandidateId(verifyResponse.candidateId);
          setRole("candidate");
          setLoginError("");
          setIsAuthenticated(true);
          localStorage.removeItem(HR_SESSION_STORAGE_KEY);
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
    localStorage.removeItem(HR_SESSION_STORAGE_KEY);
    clearCandidateTokens(); // Clear JWT tokens
    setIsAuthenticated(false);
    setRole(null);
    setUsername("");
    setPassword("");
    setLoginError("");
    setCandidateId(null);
  };

  const onRefreshHrRecords = async () => {
    const [remoteCandidates, remoteJobs] = await Promise.all([fetchCandidates(), fetchJobs()]);
    setResumeData(remoteCandidates);
    setJobPostings(remoteJobs);
    setBackendConnected(true);
    syncWarningShownRef.current = false;
  };

  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
      <div className="min-h-screen overflow-x-hidden bg-black text-white">
        <AnimatePresence mode="wait">
          {applySlug ? (
            <JobApplicationForm key="apply" applySlug={applySlug} />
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
          ) : role === "hr" ? (
            <HRDashboard
              key="hr"
              resumes={resumeData}
              setResumes={setResumeData}
              jobs={jobPostings}
              setJobs={setJobPostings}
              onRefresh={onRefreshHrRecords}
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
          position="top-right"
          autoClose={2500}
          hideProgressBar={false}
          newestOnTop
          closeOnClick
          pauseOnHover
          theme="dark"
          toastStyle={{ fontFamily: "Lexend, sans-serif" }}
        />
      </div>
    </ThemeProvider>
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
  type PreflightCheckKey = "camera" | "microphone" | "environment";
  type PreflightCheckState = "idle" | "checking" | "passed" | "failed";

  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [isInInterview, setIsInInterview] = useState(false);
  const [isExamWarningOpen, setIsExamWarningOpen] = useState(false);
  const [isPreflightOpen, setIsPreflightOpen] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [hasEnteredFullscreen, setHasEnteredFullscreen] = useState(false);
  const [pendingLaunchRoundIndex, setPendingLaunchRoundIndex] = useState<number | null>(null);
  const [completedRoundsCount, setCompletedRoundsCount] = useState(0);
  const [processingRoundIndex, setProcessingRoundIndex] = useState<number | null>(null);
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
  const [currentRound, setCurrentRound] = useState(0);
  const [dynamicQuestionsByRound, setDynamicQuestionsByRound] = useState<Record<number, InterviewQuestion[]>>({});
  const [isGeneratingQuestions, setIsGeneratingQuestions] = useState(false);
  const [isCompleted, setIsCompleted] = useState(false);
  const [selectedAnswersByRound, setSelectedAnswersByRound] = useState<Record<number, number[]>>({});
  const [reportCard, setReportCard] = useState<ReportCardData | null>(null);
  
  // Carousel states
  const [activeCarouselIndex, setActiveCarouselIndex] = useState(0);
  const [carouselDirection, setCarouselDirection] = useState(0); // -1 for left, 1 for right
  
  // Round scores state - stores scores fetched from backend
  const [roundScores, setRoundScores] = useState<import("@/lib/api").RoundScore[]>([]);
  const [, setIsLoadingRoundScores] = useState(false);

  // Waiting window state
  const [isWaitingToStart, setIsWaitingToStart] = useState(false);
  const [waitingTimeLeft, setWaitingTimeLeft] = useState(60);
  const [, setTimerInitial] = useState(60); // 60s first, then 30s
  const [isReadyToStart, setIsReadyToStart] = useState(false); // Show Start Exam button
  const [candidateMeetings, setCandidateMeetings] = useState<InterviewMeeting[]>([]);
  const [isMeetingsLoading, setIsMeetingsLoading] = useState(false);
  const [activePortalMeeting, setActivePortalMeeting] = useState<InterviewMeeting | null>(null);
  const [portalTalkingPoints, setPortalTalkingPoints] = useState<string[]>([]);
  const waitingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Track if questions are ready
  const questionsReadyRef = useRef(false);
  const autoSubmittedRef = useRef(false);
  const completeInterviewRef = useRef<(forcedReason?: "fullscreen-exit" | "tab-switch" | "proctor-violation") => void>(() => {});
  const autoSubmitRoundRef = useRef<(reason: "fullscreen-exit" | "tab-switch" | "proctor-violation") => void>(() => {});
  // Prevent duplicate round score submissions
  const roundSubmissionInFlightRef = useRef<Set<number>>(new Set());
  const roundSubmissionCompletedRef = useRef<Set<number>>(new Set());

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
    item.status === "pending" && (item.authorizationStatus === "authorized" || item.authorizationStatus === "credentials_sent" || item.authorizationStatus === "portal_accessed")
      ? { ...item, status: "selected" as const }
      : item,
  );
  const selectedInterviewJob = selectedSource
    ? selectedSource.status === "selected" || selectedSource.authorizationStatus === "authorized" || selectedSource.authorizationStatus === "credentials_sent" || selectedSource.authorizationStatus === "portal_accessed"
      ? selectedSource
      : { ...selectedSource, status: "selected" as const }
    : null;

  const completedSource =
    resumes.find((item) => item.id === candidateId && item.status === "interview_completed") ??
    null;
  const completedInterviewJob = completedSource
    ? completedSource.status === "interview_completed"
      ? completedSource
      : { ...completedSource, status: "interview_completed" as const }
    : null;

  const appliedJobs = normalizedAppliedJobs.length > 0 ? normalizedAppliedJobs : [completedInterviewJob, selectedInterviewJob].filter((item): item is ResumeCandidate => Boolean(item));
  const showSelectedPopup = Boolean(selectedInterviewJob && !isInInterview && selectedJobId !== selectedInterviewJob.id);

  const selectedJob = appliedJobs.find((item) => item.id === selectedJobId) ?? null;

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
  const actualJob = jobs.find((j) => selectedJob && j.title.toLowerCase() === selectedJob.jobRole.toLowerCase());
  const selectedTrMeeting = candidateMeetings.find(
    (meeting) =>
      (meeting.interviewType ?? "").toLowerCase() === "tr" &&
      (meeting.meetingStatus ?? "scheduled") !== "completed",
  );
  const currentJobRounds = actualJob?.interviewRounds?.length 
    ? actualJob.interviewRounds.map((r: string | { name?: string }) => typeof r === 'string' ? r : r.name || String(r))
    : INTERVIEW_ROUNDS;

  const currentRoundQuestions = dynamicQuestionsByRound[currentRound] ?? [];
  const allPreflightChecksDone = Object.values(preflightChecks).every(Boolean);
  const isAnyPreflightChecking = Object.values(preflightStatus).some((state) => state === "checking");
  const roundDetails = currentJobRounds.map((name, i) =>
    `Round ${i + 1}: ${name}`
  );
  const journeySteps = [
    "Application Submitted",
    "HR Screening",
    ...currentJobRounds.map((round) => `Round: ${round}`),
    "Interview Invitation",
    "Final Decision",
  ];

  const handleSelectJob = (job: ResumeCandidate) => {
    if (selectedJobId !== job.id) {
      setPendingLaunchRoundIndex(null);
      setProcessingRoundIndex(null);
      setSelectedAnswersByRound({});
      setReportCard(null);
      setIsCompleted(false);
      
      const jobRounds = job.interviewRounds?.length 
        ? job.interviewRounds.map((r: string | { name?: string }) => typeof r === 'string' ? r : r.name || String(r))
        : INTERVIEW_ROUNDS;
      
      const countCompleted = job.status === "interview_completed" ? jobRounds.length : 0;
      setCompletedRoundsCount(countCompleted);

      // Calculate starting index for carousel based on actual progress
      let startIdx = 0;
      if (job.status === "pending") {
        startIdx = 1; // HR Screening
      } else if (job.status === "selected") {
        // Start at the first interview round (index 2 now that Invitation moved after rounds)
        // If we want more precision, we'd need to wait for fetchRoundScores
        startIdx = 2; 
      } else if (job.status === "interview_completed") {
        const totalSteps = 2 + jobRounds.length + 2; // Submitted + Screening + Rounds + Invitation + Decision
        startIdx = totalSteps - 1; 
      }
      setActiveCarouselIndex(startIdx);
      setCarouselDirection(0);
    }
    setSelectedJobId(job.id);
  };

  const handleNextCarousel = () => {
    if (activeCarouselIndex < journeySteps.length - 1) {
      setCarouselDirection(1);
      setActiveCarouselIndex((prev) => prev + 1);
    }
  };

  const handlePrevCarousel = () => {
    if (activeCarouselIndex > 0) {
      setCarouselDirection(-1);
      setActiveCarouselIndex((prev) => prev - 1);
    }
  };

  // Fetch round scores when selected job changes
  useEffect(() => {
    if (!selectedJobId || !candidateId) {
      setRoundScores([]);
      return;
    }

    const fetchRoundScores = async () => {
      setIsLoadingRoundScores(true);
      try {
        const scores = await getCandidateRoundScores(candidateId);
        setRoundScores(scores);
        
         const currentJob = jobs.find(j => selectedJob && j.title.toLowerCase() === selectedJob.jobRole.toLowerCase());
         if (currentJob) {
            const jobScores = scores.filter(s => s.jobId === currentJob.id);
            const maxCompletedRoundIndex = jobScores.length > 0 ? Math.max(...jobScores.map(s => s.roundIndex)) : -1;
            if (maxCompletedRoundIndex >= 0) {
              const nextRound = maxCompletedRoundIndex + 1;
              setCompletedRoundsCount(nextRound);
              
              // Automatically jump carousel to the current active round (index 2 + roundIndex now that Invitation moved)
              const activeStep = 2 + nextRound;
              if (activeStep < (2 + (currentJob.interviewRounds?.length || INTERVIEW_ROUNDS.length) + 1)) {
                setActiveCarouselIndex(activeStep);
              } else {
                setActiveCarouselIndex(2 + (currentJob.interviewRounds?.length || INTERVIEW_ROUNDS.length)); // TR Interview / Final Decision
              }
            }
         }
      } catch (error) {
        console.error("Failed to fetch round scores:", error);
      } finally {
        setIsLoadingRoundScores(false);
      }
    };

    void fetchRoundScores();
  // Only refetch when the selected job id or candidate id change.
  // jobs and selectedJob are intentionally omitted to avoid refetch storms
  // caused by object identity changes elsewhere in the UI.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedJobId, candidateId]);

  useEffect(() => {
    let disposed = false;
    const loadCandidateMeetings = async () => {
      setIsMeetingsLoading(true);
      try {
        const items = await fetchCandidateInterviews(candidateId);
        if (!disposed) {
          setCandidateMeetings(items);
        }
      } catch {
        if (!disposed) {
          setCandidateMeetings([]);
        }
      } finally {
        if (!disposed) {
          setIsMeetingsLoading(false);
        }
      }
    };

    void loadCandidateMeetings();

    return () => {
      disposed = true;
    };
  }, [candidateId]);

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
      const items = await fetchCandidateInterviews(candidateId);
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
    const intervalId = window.setInterval(async () => {
      try {
        const items = await fetchCandidateInterviews(candidateId);
        if (disposed) {
          return;
        }
        setCandidateMeetings(items);
        const latest = items.find((item) => item.id === activePortalMeeting.id);
        if (latest) {
          setActivePortalMeeting(latest);
        }
      } catch {
        // Keep current state if polling fails.
      }
    }, 4000);

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
    };
  }, [activePortalMeeting, candidateId]);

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

  const enterInterview = async () => {
    if (!selectedInterviewJob) {
      return;
    }
    setSelectedJobId(selectedInterviewJob.id);
    setProcessingRoundIndex(null);
    
    let startRound = 0;
    try {
      const scores = await getCandidateRoundScores(candidateId);
      setRoundScores(scores);
      const currentJob = jobs.find(j => j.title.toLowerCase() === selectedInterviewJob.jobRole.toLowerCase());
      if (currentJob) {
         const jobScores = scores.filter(s => s.jobId === currentJob.id);
         const maxCompletedRoundIndex = jobScores.length > 0 ? Math.max(...jobScores.map(s => s.roundIndex)) : -1;
         if (maxCompletedRoundIndex >= 0) {
            startRound = maxCompletedRoundIndex + 1;
            setCompletedRoundsCount(startRound);
         }
      }
    } catch {
      // Ignore errors when fetching round scores
    }

    setPendingLaunchRoundIndex(startRound);
    resetPreflightChecks();
    setIsPreflightOpen(true);
  };

  const onSelectedPopupOpenChange = (open: boolean) => {
    if (open || !selectedInterviewJob) {
      return;
    }
    setSelectedJobId(selectedInterviewJob.id);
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

    setIsGeneratingQuestions(true);
    setIsConnecting(true);
    questionsReadyRef.current = false;

    // Start timer and AI generation in parallel
    setIsConnecting(false);
    setIsPreflightOpen(false);
    setTimerInitial(60);
    setWaitingTimeLeft(60);
    setIsWaitingToStart(true);

    // Start AI question generation
    try {
      const questionsByRound: Record<number, InterviewQuestion[]> = {};
      for (let i = 0; i < currentJobRounds.length; i++) {
        const data = await generateInterviewQuestions(actualJob.id, currentJobRounds[i]);
        if (data && Array.isArray(data.questions)) {
          questionsByRound[i] = data.questions as InterviewQuestion[];
        } else {
          questionsByRound[i] = [];
        }
      }
      setDynamicQuestionsByRound(questionsByRound);
      setIsGeneratingQuestions(false);
      questionsReadyRef.current = true;
      // If timer is at 0, start the exam immediately
      if (waitingTimeLeft === 0 && isWaitingToStart) {
        setIsWaitingToStart(false);
        setTimeout(() => {
          startExamPortal();
        }, 500);
      }
    } catch (error) {
      // Log error for debugging and show user-friendly message
      console.error("Failed to generate AI questions:", error);
      toast.error("Failed to generate AI questions. Please try again.");
      setIsGeneratingQuestions(false);
      setIsConnecting(false);
    }
  };

  // Called after waiting window finishes
  const startExamPortal = () => {
    // Only call requestFullscreen directly in user gesture handler
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen()
        .then(() => {
          setHasEnteredFullscreen(true);
          proceedToExam();
        })
        .catch(() => {
          toast.error("Fullscreen permission is required to start the exam.");
        });
      return;
    }
    proceedToExam();
  };

  // Helper to proceed to exam after fullscreen
  const proceedToExam = () => {
    const targetRound = pendingLaunchRoundIndex ?? completedRoundsCount;
    autoSubmittedRef.current = false;
    setIsExamWarningOpen(false);
    setIsInInterview(true);
    setCurrentRound(targetRound);
    setSelectedAnswersByRound((prev) => ({
      ...prev,
      [targetRound]: prev[targetRound] ?? [],
    }));
    setReportCard(null);
    setIsCompleted(false);
    toast.success("Exam started in fullscreen mode.");
  };

  // Waiting window countdown effect
  useEffect(() => {
    if (!isWaitingToStart) {
      if (waitingTimerRef.current) {
        clearInterval(waitingTimerRef.current);
        waitingTimerRef.current = null;
      }
      return;
    }
    waitingTimerRef.current = setInterval(() => {
      setWaitingTimeLeft((prev) => {
        if (prev <= 1) {
          // Timer hit 0
          if (questionsReadyRef.current) {
            clearInterval(waitingTimerRef.current!);
            waitingTimerRef.current = null;
            setIsWaitingToStart(false);
            setIsReadyToStart(true); // Show Start Exam button
            return 0;
          } else {
            // Not ready: reset timer to 30s for subsequent rounds
            setTimerInitial(30);
            return 30;
          }
        }
        return prev - 1;
      });
    }, 1000);
    return () => {
      if (waitingTimerRef.current) {
        clearInterval(waitingTimerRef.current);
        waitingTimerRef.current = null;
      }
    };
  }, [isWaitingToStart]);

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

  const runPreflightCheck = async (key: PreflightCheckKey) => {
    setPreflightStatus((prev) => ({
      ...prev,
      [key]: "checking",
    }));
    setPreflightMessages((prev) => ({
      ...prev,
      [key]: "Checking...",
    }));

    if (key === "environment") {
      const confirmed = window.confirm("Confirm that you are in a quiet environment with no distractions.");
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

    const constraints = key === "camera" ? { video: true, audio: false } : { video: false, audio: true };

    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      const tracks = key === "camera" ? stream.getVideoTracks() : stream.getAudioTracks();
      const isTrackAvailable = tracks.length > 0 && tracks.some((track) => track.readyState === "live");

      stream.getTracks().forEach((track) => track.stop());

      if (!isTrackAvailable) {
        setPreflightCheckResult(
          key,
          false,
          key === "camera" ? "No active camera stream detected." : "No active microphone stream detected.",
          "failed",
        );
        return;
      }

      setPreflightCheckResult(
        key,
        true,
        key === "camera" ? "Camera check passed." : "Microphone check passed.",
        "passed",
      );
    } catch (error) {
      const errorName = error instanceof DOMException ? error.name : "UnknownError";
      let failureMessage = "Permission denied or device unavailable.";

      if (errorName === "NotFoundError") {
        failureMessage = key === "camera" ? "No camera device found." : "No microphone device found.";
      } else if (errorName === "NotReadableError") {
        failureMessage = key === "camera"
          ? "Camera is currently in use by another application."
          : "Microphone is currently in use by another application.";
      }

      setPreflightCheckResult(key, false, failureMessage, "failed");
    }
  };

  const getSelectionHint = () => {
    if (!selectedJob) {
      return "Choose a job from the left panel to continue.";
    }
    if (selectedJob.status === "selected") {
      return `Ready for interview: ${INTERVIEW_ROUNDS.length} rounds unlocked.`;
    }
    if (selectedJob.status === "interview_completed") {
      return "Interview completed. You can view your report card from the completion panel.";
    }
    return "Application under review. HR will unlock interview access once shortlisted.";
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

  const completeInterview = (forcedReason?: "fullscreen-exit" | "tab-switch" | "proctor-violation") => {
    const roundScores = currentJobRounds.map((roundName, roundIndex) => {
      const questions = dynamicQuestionsByRound[roundIndex] ?? [];
      const selectedAnswers = selectedAnswersByRound[roundIndex] ?? [];

      const correct = questions.reduce((count, question, questionIndex) => {
        return selectedAnswers[questionIndex] === question.correctOptionIndex ? count + 1 : count;
      }, 0);

      return {
        roundName,
        correct,
        total: questions.length,
      };
    });

    const totalQuestions = roundScores.reduce((sum, round) => sum + round.total, 0);
    const totalCorrect = roundScores.reduce((sum, round) => sum + round.correct, 0);
    const percentage = totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;

    const candidateName = selectedJob?.candidateName ?? selectedInterviewJob?.candidateName ?? "Candidate";
    const jobRole = selectedJob?.jobRole ?? selectedInterviewJob?.jobRole ?? "Not specified";


    const reportCardData = {
      candidateName,
      jobRole,
      completedAt: new Date().toISOString(),
      totalCorrect,
      totalQuestions,
      percentage,
      roundScores,
    };
    setReportCard(reportCardData);

    if (selectedJobId) {
      setResumes((prev) => {
        const updated = prev.map((item) => {
          if (item.id === selectedJobId) {
            return {
              ...item,
              status: "interview_completed" as const,
              results: reportCardData,
            };
          }
          return item;
        });
        // Persist to backend
        void saveCandidates(updated as ResumeCandidate[]).catch(() => {
          toast.error("Failed to save candidate results to backend.");
        });
        return updated;
      });
    }

    setIsInInterview(false);
    setIsCompleted(true);
    if (forcedReason === "fullscreen-exit") {
      toast.error(`Exam auto-submitted: fullscreen was exited. Final score: ${percentage}%`);
    } else if (forcedReason === "tab-switch") {
      toast.error(`Exam auto-submitted: tab switching was detected. Final score: ${percentage}%`);
    } else {
      toast.success(`Interview completed. Final score: ${percentage}%`);
    }
  };

  useEffect(() => {
    completeInterviewRef.current = completeInterview;
  });

  const autoSubmitCurrentRound = (reason: "fullscreen-exit" | "tab-switch" | "proctor-violation") => {
    // Save the round score to backend before auto-submitting
    void calculateAndSaveRoundScore(currentRound);
    
    if (currentRound < currentJobRounds.length - 1) {
      setIsInInterview(false);
      setProcessingRoundIndex(currentRound);
      toast.error(
        reason === "fullscreen-exit"
          ? "Current round auto-submitted: fullscreen was exited."
          : reason === "proctor-violation"
            ? "Current round auto-submitted: multiple people detected in frame."
            : "Current round auto-submitted: tab switching was detected.",
      );
      setTimeout(() => {
        setProcessingRoundIndex(null);
        setCompletedRoundsCount((prev) => Math.max(prev, currentRound + 1));
        toast.info(`${INTERVIEW_ROUNDS[currentRound]} auto-submitted. ${INTERVIEW_ROUNDS[currentRound + 1]} unlocked.`);
      }, 900);
      return;
    }

    setIsInInterview(false);
    setProcessingRoundIndex(currentRound);
    toast.error(
      reason === "fullscreen-exit"
        ? "Final round auto-submitted: fullscreen was exited."
        : reason === "proctor-violation"
          ? "Final round auto-submitted: multiple people detected in frame."
          : "Final round auto-submitted: tab switching was detected.",
    );
    setTimeout(() => {
      setProcessingRoundIndex(null);
      setCompletedRoundsCount(INTERVIEW_ROUNDS.length);
      completeInterview();
    }, 1100);
  };
  useEffect(() => {
    autoSubmitRoundRef.current = autoSubmitCurrentRound;
  });

  // Helper to calculate and save round score
  const calculateAndSaveRoundScore = async (roundIndex: number, manualCorrect?: number) => {
    if (!selectedJobId || !actualJob) return;
    // If this round has already been submitted successfully, skip
    if (roundSubmissionCompletedRef.current.has(roundIndex)) return;
    // If a submission is already in-flight for this round, skip
    if (roundSubmissionInFlightRef.current.has(roundIndex)) return;
    // Mark as in-flight
    roundSubmissionInFlightRef.current.add(roundIndex);
    
    const questions = dynamicQuestionsByRound[roundIndex] ?? [];
    const selectedAnswers = selectedAnswersByRound[roundIndex] ?? [];
    
    const correct = manualCorrect !== undefined ? manualCorrect : questions.reduce((count, question, questionIndex) => {
      return selectedAnswers[questionIndex] === question.correctOptionIndex ? count + 1 : count;
    }, 0);
    
    const total = questions.length;
    const percentage = total > 0 ? Math.round((correct / total) * 100) : 0;
    const roundName = currentJobRounds[roundIndex] || `Round ${roundIndex + 1}`;
    
    try {
      await submitRoundScore({
        candidateId: candidateId!,
        jobId: actualJob.id,
        roundName,
        roundIndex,
        correctAnswers: correct,
        totalQuestions: total,
        percentage,
      });
      // mark completed to avoid duplicate submissions
      roundSubmissionCompletedRef.current.add(roundIndex);
    } catch (err) {
      console.error("Failed to submit round score:", err);
      toast.error("Failed to submit round score. Please try again.");
    } finally {
      // clear in-flight marker regardless of success so retries are possible on failure
      roundSubmissionInFlightRef.current.delete(roundIndex);
    }
  };

  const submitCurrentRound = (manualScore?: number) => {
    const selectedAnswers = selectedAnswersByRound[currentRound] ?? [];
    
    // Skip unanswered check for manual scores (coding rounds)
    if (manualScore === undefined) {
      const unansweredExists = currentRoundQuestions.some((_, questionIndex) => selectedAnswers[questionIndex] === undefined);

      if (unansweredExists) {
        toast.error("Please answer all questions in this round before continuing.");
        return;
      }
    }

    // Save the round score to backend
    const scoreToSubmit = typeof manualScore === 'number' ? manualScore : undefined;
    void calculateAndSaveRoundScore(currentRound, scoreToSubmit);

    if (currentRound < INTERVIEW_ROUNDS.length - 1) {
      setIsInInterview(false);
      setProcessingRoundIndex(currentRound);
      toast.info("Round submitted. AI is evaluating your responses...");
      setTimeout(() => {
        setProcessingRoundIndex(null);
        setCompletedRoundsCount((prev) => Math.max(prev, currentRound + 1));
        toast.success(`${INTERVIEW_ROUNDS[currentRound]} completed. ${INTERVIEW_ROUNDS[currentRound + 1]} unlocked.`);
      }, 1200);
      return;
    }

    setIsInInterview(false);
    setProcessingRoundIndex(currentRound);
    toast.info("Final round submitted. AI is evaluating final performance...");
    setTimeout(() => {
      setProcessingRoundIndex(null);
      setCompletedRoundsCount(INTERVIEW_ROUNDS.length);
      completeInterview();
    }, 1400);
  };

  useEffect(() => {
    if (!isInInterview) {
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
  }, [isInInterview, hasEnteredFullscreen]);

  const backToDashboard = () => {
    setIsInInterview(false);
    setHasEnteredFullscreen(false);
    autoSubmittedRef.current = false;
    setIsCompleted(false);
    setCurrentRound(0);
    setSelectedAnswersByRound({});
    setReportCard(null);
    setSelectedJobId(null);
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

  const carouselVariants = {
    enter: (direction: number) => ({
      x: direction > 0 ? 300 : -300,
      opacity: 0
    }),
    center: {
      zIndex: 1,
      x: 0,
      opacity: 1
    },
    exit: (direction: number) => ({
      zIndex: 0,
      x: direction < 0 ? 300 : -300,
      opacity: 0
    })
  };

  return (
    <motion.div
      key="candidate-dashboard"
      className="relative min-h-screen overflow-hidden bg-slate-50 px-4 py-6 sm:px-6 lg:px-10"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      transition={{ duration: 0.35 }}
    >
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_12%_10%,rgba(16,185,129,0.08),transparent_30%),radial-gradient(circle_at_92%_8%,rgba(59,130,246,0.10),transparent_30%)]" />
      <div className="relative">
        {/* Waiting window before exam starts */}
        {(isWaitingToStart || isReadyToStart) && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
            <div className="rounded-2xl bg-white px-8 py-10 shadow-xl flex flex-col items-center">
              <Clock3 className="mb-4 size-12 text-indigo-600 animate-pulse" />
              <h2 className="text-2xl font-bold mb-2 text-slate-900">Your test will start soon</h2>
              {isWaitingToStart && <>
                <p className="mb-4 text-lg text-slate-700">Please get ready. The test will begin in:</p>
                <div className="text-5xl font-mono font-bold text-indigo-700 mb-6">{waitingTimeLeft}s</div>
                <p className="text-sm text-slate-500">Do not refresh or close this window.</p>
                {/* AI question generation loader removed */}
              </>}
              {isReadyToStart && (
                <>
                  <p className="mb-4 text-lg text-slate-700">Click below to start your exam in fullscreen mode.</p>
                  <button
                    onClick={() => {
                      setIsReadyToStart(false);
                      startExamPortal();
                    }}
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
          <>
            <ExamPortal
              jobId={actualJob?.id ?? selectedJobId!}
              candidateId={candidateId!}
              currentRound={currentRound}
              questions={currentRoundQuestions}
              selectedAnswers={selectedAnswersByRound[currentRound] ?? []}
              onSelectAnswer={handleSelectAnswer}
              onSubmitRound={submitCurrentRound}
              onCodingComplete={(results: { score: number }) => {
                const mockCorrect = results.score > 70 ? currentRoundQuestions.length : Math.floor(results.score / 100 * currentRoundQuestions.length);
                submitCurrentRound(mockCorrect); 
              }}
              candidateName={selectedJob?.candidateName ?? selectedInterviewJob?.candidateName ?? "Candidate"}
              jobRole={selectedJob?.jobRole ?? selectedInterviewJob?.jobRole ?? "Role"}
              currentJobRounds={currentJobRounds}
            />
            <ProctoringOverlay 
              onWarningTriggered={handleWarningTriggered}
              onAutoSubmit={handleProctorAutoSubmit}
            />
          </>
        ) : (
          <>
      <TopBar roleLabel="Candidate Workspace" onLogout={onLogout} />



      {!isCompleted ? (
        <>
        <Card className="mt-5 border-cyan-200/70 bg-white/95 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-slate-900">
              <Video className="size-5 text-cyan-600" /> TR Interview Portal
            </CardTitle>
            <CardDescription>
              Join your Technical Round interview directly from the candidate portal.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isMeetingsLoading ? (
              <p className="text-sm text-slate-500">Loading interview schedule...</p>
            ) : selectedTrMeeting ? (
              <div className="flex flex-col gap-3 rounded-2xl border border-cyan-200 bg-cyan-50/40 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-semibold text-slate-900">{selectedTrMeeting.title}</p>
                  <p className="text-xs text-slate-600">
                    Scheduled: {new Date(selectedTrMeeting.startAt).toLocaleString()} ({selectedTrMeeting.timezone})
                  </p>
                </div>
                <Button
                  className="bg-slate-900 text-white hover:bg-slate-800"
                  onClick={() => void openCandidatePortalRoom(selectedTrMeeting)}
                >
                  Enter TR Interview Room
                </Button>
              </div>
            ) : (
              <p className="text-sm text-slate-600">No TR interview has been scheduled yet. HR will notify you once ready.</p>
            )}
          </CardContent>
        </Card>

        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Card className="order-1 border-slate-200 bg-white shadow-sm lg:sticky lg:top-6 lg:self-start">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-slate-900">
                <Briefcase className="size-5 text-emerald-600" /> Applied Jobs
              </CardTitle>
              <CardDescription>Select the job for which you booked an interview slot.</CardDescription>
            </CardHeader>
            <CardContent className="candidate-scroll max-h-[560px] space-y-3 overflow-auto pr-1">
              {appliedJobs.map((job) => (
                <motion.button
                  key={job.id}
                  onClick={() => handleSelectJob(job)}
                  whileTap={{ scale: 0.995 }}
                  className={`w-full overflow-hidden rounded-2xl border p-4 text-left transition-all duration-300 hover:shadow-md ${
                    selectedJobId === job.id
                      ? "border-indigo-400 bg-indigo-50/50 shadow-[0_8px_30px_rgb(0,0,0,0.04)] ring-1 ring-indigo-400"
                      : "border-slate-200/80 bg-white/80 hover:-translate-y-0.5"
                  }`}
                >
                  <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
                    <div>
                      <p className="font-semibold capitalize text-slate-900">{job.jobRole.toLowerCase()}</p>
                      <p className="text-xs text-slate-600">Application ID: {job.id.toUpperCase()}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                      {job.status === "selected" ? (
                        <Badge className="border border-emerald-200 bg-emerald-50 text-emerald-700">Interview Selected</Badge>
                      ) : job.status === "interview_completed" ? (
                        <Badge className="border border-sky-200 bg-sky-50 text-sky-700">Completed</Badge>
                      ) : (
                        <Badge className="border border-slate-200 bg-slate-100 text-slate-700">Under Review</Badge>
                      )}
                    </div>
                  </div>
                </motion.button>
              ))}
            </CardContent>
          </Card>

          <Card className="order-2 rounded-3xl border-slate-200/80 bg-white/95 shadow-xl shadow-slate-200/40 backdrop-blur-xl lg:col-span-2">
            <CardHeader className="border-b border-slate-100 pb-5">
              <CardTitle className="flex items-center gap-2 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
                <Code2 className="size-6 text-indigo-600" /> Interview Center
              </CardTitle>
              <CardDescription className="text-base">Proceed through all rounds when selected.</CardDescription>
            </CardHeader>
            <CardContent>
              {!isInInterview ? (
                <div className="space-y-4">
                  <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold uppercase tracking-wide text-indigo-600/80">Selection Overview</p>
                      {selectedJob && <p className="text-[10px] font-medium text-slate-400">APP ID: {selectedJob.id.toUpperCase()}</p>}
                    </div>
                    <p className="mt-2 text-lg font-bold capitalize text-slate-800">
                    {selectedJob ? selectedJob.jobRole.toLowerCase() : "No active application selected"}
                    </p>
                    <p className="mt-1 text-sm text-slate-500">{getSelectionHint()}</p>
                  </div>

                  <AnimatePresence mode="wait">
                    {selectedJob ? (
                      <motion.div
                        key={selectedJob.id}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.2 }}
                        className="space-y-4"
                      >

                        <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
                          <div className="mb-4 flex items-center justify-between">
                            <div>
                              <p className="text-sm font-semibold uppercase tracking-wide text-indigo-600/80">Interview Journey</p>
                              <p className="text-xs text-slate-400">Step {activeCarouselIndex + 1} of {journeySteps.length}</p>
                            </div>
                            <div className="flex gap-1">
                              {journeySteps.map((_, i) => (
                                <div 
                                  key={i} 
                                  className={`h-1 w-4 rounded-full transition-all duration-300 ${
                                    i === activeCarouselIndex ? "bg-indigo-600 w-6" : "bg-slate-200"
                                  }`} 
                                />
                              ))}
                            </div>
                          </div>

                          <div className="relative min-h-[160px] overflow-hidden">
                            <AnimatePresence initial={false} custom={carouselDirection} mode="wait">
                              <motion.div
                                key={activeCarouselIndex}
                                custom={carouselDirection}
                                variants={carouselVariants}
                                initial="enter"
                                animate="center"
                                exit="exit"
                                transition={{
                                  x: { type: "spring", stiffness: 300, damping: 30 },
                                  opacity: { duration: 0.2 }
                                }}
                                className="w-full"
                              >
                                {(() => {
                                  const index = activeCarouselIndex;
                                  const step = journeySteps[index];
                                  let state: "completed" | "active" | "locked" | "processing" = "locked";

                                  if (selectedJob.status === "pending") {
                                    if (index === 0) state = "completed";
                                    else if (index === 1) state = "active";
                                  } else if (selectedJob.status === "selected" || selectedJob.status === "interview_completed") {
                                    if (index <= 1) state = "completed";
                                  }

                                  const roundIndex = index - 2;
                                  const isRoundStep = roundIndex >= 0 && roundIndex < currentJobRounds.length;

                                  if (isRoundStep) {
                                    if (selectedJob.status === "interview_completed") {
                                      state = "completed";
                                    } else if (processingRoundIndex === roundIndex) {
                                      state = "processing";
                                    } else if (roundIndex < completedRoundsCount) {
                                      state = "completed";
                                    } else if (roundIndex === completedRoundsCount && selectedJob.status === "selected") {
                                      state = "active";
                                    } else {
                                      state = "locked";
                                    }
                                  }

                                  if (step === "Interview Invitation") {
                                    const trRoundIndex = currentJobRounds.length + 2;
                                    if (index === trRoundIndex) {
                                      if (selectedJob.status === "interview_completed") {
                                        state = "completed";
                                      } else if (completedRoundsCount >= currentJobRounds.length && selectedJob.status === "selected") {
                                        state = "active";
                                      }
                                    }
                                  }

                                  if (step === "Final Decision") {
                                    state = selectedJob.status === "interview_completed" ? "completed" : "locked";
                                  }

                                  const isComplete = state === "completed";
                                  const isCurrent = state === "active";
                                  const isProcessing = state === "processing";
                                  const isLocked = state === "locked";

                                  return (
                                    <div className={`rounded-xl p-4 transition-all ${
                                      isLocked ? "bg-slate-50/50 opacity-60" : "bg-white"
                                    }`}>
                                      <div className="flex items-center gap-4">
                                        <div className={`flex size-12 items-center justify-center rounded-2xl text-lg font-bold shadow-sm ${
                                          isComplete ? "bg-emerald-100 text-emerald-700" :
                                          isProcessing ? "bg-amber-100 text-amber-700" :
                                          isCurrent ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-400"
                                        }`}>
                                          {isProcessing ? <Loader2 className="size-6 animate-spin" /> : 
                                           isComplete ? <CheckCircle2 className="size-6" /> : index + 1}
                                        </div>
                                        <div>
                                          <h4 className={`text-lg font-bold ${isCurrent ? "text-slate-900" : "text-slate-700"}`}>
                                            {step}
                                          </h4>
                                          <p className="text-sm text-slate-500">
                                            {isComplete ? "Successfully Completed" :
                                             isCurrent ? "Action Required" :
                                             isProcessing ? "AI Evaluation in Progress" : "Round Locked"}
                                          </p>
                                        </div>
                                        {isLocked && <div className="ml-auto flex size-10 items-center justify-center rounded-full bg-slate-100 text-slate-400"><AlertTriangle className="size-5" /></div>}
                                      </div>

                                      {isRoundStep && isCurrent ? (
                                        <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/30 p-4">
                                          <p className="text-sm text-slate-700 leading-relaxed">{roundDetails[roundIndex]}</p>
                                          <Button
                                            className="mt-4 w-full bg-slate-900 py-6 text-base font-semibold text-white shadow-lg hover:bg-slate-800 transition-all hover:scale-[1.02] active:scale-[0.98]"
                                            onClick={() => startRoundAssessment(roundIndex)}
                                          >
                                            Start Assessment
                                          </Button>
                                        </div>
                                      ) : null}

                                      {isRoundStep && isComplete ? (
                                        <div className="mt-4">
                                          {(() => {
                                            const score = roundScores.find(s => s.roundIndex === roundIndex);
                                            if (score) {
                                              return (
                                                <div className="rounded-xl border border-emerald-100 bg-emerald-50/30 p-3">
                                                  <div className="flex items-center justify-between mb-2">
                                                    <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">Performance Metrics</span>
                                                    <span className="text-sm font-bold text-emerald-800">{score.percentage}%</span>
                                                  </div>
                                                  <div className="h-2 w-full rounded-full bg-emerald-200/50">
                                                    <div className="h-full rounded-full bg-emerald-500 transition-all duration-1000" style={{ width: `${score.percentage}%` }} />
                                                  </div>
                                                  <p className="mt-2 text-xs font-medium text-emerald-700">
                                                    Score: {score.correctAnswers} out of {score.totalQuestions} questions correct.
                                                  </p>
                                                </div>
                                              );
                                            }
                                            return null;
                                          })()}
                                        </div>
                                      ) : null}
                                    </div>
                                  );
                                })()}
                              </motion.div>
                            </AnimatePresence>
                          </div>

                          <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-4">
                            <Button
                              variant="ghost"
                              onClick={handlePrevCarousel}
                              disabled={activeCarouselIndex === 0}
                              className="text-slate-500 hover:bg-slate-100"
                            >
                              <Briefcase className="mr-2 size-4 rotate-180" /> Previous
                            </Button>
                            <Button
                              variant="ghost"
                              onClick={handleNextCarousel}
                              disabled={activeCarouselIndex === journeySteps.length - 1}
                              className="text-indigo-600 hover:bg-indigo-50"
                            >
                              Next <Briefcase className="ml-2 size-4" />
                            </Button>
                          </div>
                        </div>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>
        </>
      ) : (
        <CompletionPage reportCard={reportCard} onDownloadReportCard={downloadReportCard} onBackToDashboard={backToDashboard} />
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
          onComplete={(payload) => {
            void saveInterviewAnalytics(activePortalMeeting.id, {
              confidenceScore: payload.confidenceScore,
              eyeContactScore: payload.eyeContactScore,
              finalScore: payload.finalScore,
              source: "candidate",
            });
            void closeCandidatePortalRoom();
          }}
        />
      ) : null}

      <Dialog open={showSelectedPopup} onOpenChange={onSelectedPopupOpenChange}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] border-slate-200 bg-white text-slate-900 sm:w-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-slate-900">
              <Sparkles className="size-5 text-emerald-600" /> You Are Selected for Interview
            </DialogTitle>
            <DialogDescription>
              HR has shortlisted your profile. Click below to take an interview.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button className="bg-slate-900 text-white hover:bg-slate-800" onClick={enterInterview}>
              Take an Interview
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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

      <Dialog open={isPreflightOpen} onOpenChange={(open) => !isConnecting && !isGeneratingQuestions && setIsPreflightOpen(open)}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] border-slate-200 bg-white text-slate-900 sm:w-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-slate-900">
              <Video className="size-5 text-slate-700" /> Pre-Interview Checklist
            </DialogTitle>
            <DialogDescription>
              Complete these checks before starting your AI interview round.
            </DialogDescription>
          </DialogHeader>

          {/* Show timer instead of loader when generating questions */}
          {isGeneratingQuestions ? (
            <div className="flex flex-col items-center justify-center py-10">
              <Clock3 className="mb-4 size-12 text-indigo-600 animate-pulse" />
              <h2 className="text-2xl font-bold mb-2 text-slate-900">Your test will start soon</h2>
              <p className="mb-4 text-lg text-slate-700">Please get ready. The test will begin in:</p>
              <div className="text-5xl font-mono font-bold text-indigo-700 mb-6">{waitingTimeLeft}s</div>
              <p className="text-sm text-slate-500">Do not refresh or close this window.</p>
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => void runPreflightCheck("camera")}
                  disabled={isConnecting || isGeneratingQuestions || preflightStatus.camera === "checking"}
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
                  disabled={isConnecting || isGeneratingQuestions || preflightStatus.microphone === "checking"}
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
                  disabled={isConnecting || isGeneratingQuestions || preflightStatus.environment === "checking"}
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
                  disabled={isConnecting || isGeneratingQuestions}
                >
                  Cancel
                </Button>
                <Button
                  className="bg-slate-900 text-white hover:bg-slate-800"
                  onClick={launchInterviewAfterChecks}
                  disabled={isConnecting || isGeneratingQuestions || isAnyPreflightChecking}
                >
                  I am ready
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
          </>
        )}
      </div>
    </motion.div>
  );
}

function ExamPortal({
  jobId,
  candidateId,
  currentRound,
  questions,
  selectedAnswers,
  onSelectAnswer,
  onSubmitRound,
  onCodingComplete,
  candidateName,
  jobRole,
  currentJobRounds,
}: {
  jobId: string;
  candidateId: string;
  currentRound: number;
  questions: InterviewQuestion[];
  selectedAnswers: number[];
  onSelectAnswer: (questionIndex: number, optionIndex: number) => void;
  onSubmitRound: (manualScore?: number) => void;
  onCodingComplete: (results: { score: number }) => void;
  candidateName: string;
  jobRole: string;
  currentJobRounds: (string | { name?: string })[];
}) {
  const roundName = typeof currentJobRounds[currentRound] === 'string'
    ? (currentJobRounds[currentRound] as string)
    : (currentJobRounds[currentRound] as { name?: string }).name ?? `Round ${currentRound + 1}`;

  const isCodingRound = roundName?.toLowerCase().includes("coding");

  const roundTimeLimitSeconds = [1800, 1500, 1200, 2400, 900][currentRound] ?? 1200;

  const [timeRemaining, setTimeRemaining] = useState(roundTimeLimitSeconds);
  const progress = ((currentRound + 1) / currentJobRounds.length) * 100;
  const answeredCount = selectedAnswers.filter((ans) => ans !== undefined).length;

  // Move useEffect calls before any conditional returns
  useEffect(() => {
    setTimeRemaining(roundTimeLimitSeconds);
  }, [roundTimeLimitSeconds]);

  useEffect(() => {
    if (timeRemaining <= 0 || roundTimeLimitSeconds <= 0) {
      return;
    }

    const timer = setInterval(() => {
      setTimeRemaining((prev) => Math.max(0, prev - 1));
    }, 1000);

    return () => clearInterval(timer);
  }, [timeRemaining, roundTimeLimitSeconds]);

  if (isCodingRound) {
    return (
      <div className="fixed inset-0 z-[100] bg-white">
        <CodingAssessment
          jobId={jobId}
          candidateId={candidateId}
          roundName={roundName}
          onComplete={onCodingComplete}
          timeLeftSeconds={roundTimeLimitSeconds}
        />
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
              Round {currentRound + 1} of {INTERVIEW_ROUNDS.length}
            </Badge>
            <Badge className="border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700">
              <Clock3 className="mr-1 size-3" /> {roundTimeLimitSeconds > 0 ? `${minutes}:${seconds} Remaining` : "No Time Limit"}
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
        currentRound={currentRound}
        questions={questions}
        selectedAnswers={selectedAnswers}
        onSelectAnswer={onSelectAnswer}
        onSubmitRound={onSubmitRound}
      />
    </div>
  );
}

function InterviewRounds({
  currentRound,
  questions,
  selectedAnswers,
  onSelectAnswer,
  onSubmitRound,
}: {
  currentRound: number;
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
    <div className="space-y-6 pb-24">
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
              disabled={!allAnswered || !isCurrentAnswered}
              onClick={() => onSubmitRound()}
              className={`sm:ml-auto ${
                allAnswered && isCurrentAnswered
                  ? "bg-emerald-600 text-white hover:bg-emerald-700"
                  : "cursor-not-allowed border border-slate-200 bg-slate-100 text-slate-400"
              }`}
            >
              {currentRound === INTERVIEW_ROUNDS.length - 1 ? "Finish Interview" : "Submit Round and Continue"}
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
    <header className="flex flex-col items-start justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-4 shadow-sm sm:flex-row sm:items-center sm:px-5">
      <div>
        <p className="text-xs uppercase tracking-[0.2em] text-slate-500">Recruitment Automation</p>
        <h1 className="text-xl font-semibold text-slate-900">{roleLabel}</h1>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge className="border border-slate-200 bg-slate-50 text-slate-600">
          <Clock3 className="mr-1 size-3" /> Live Session
        </Badge>
        <Button variant="ghost" className="text-slate-700 hover:bg-slate-100" onClick={onLogout}>
          Logout
        </Button>
      </div>
    </header>
  );
}

export default App;
