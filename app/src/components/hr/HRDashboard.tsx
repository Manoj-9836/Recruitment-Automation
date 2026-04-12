import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "react-toastify";
import {
  AlertCircle,
  Briefcase,
  Calendar,
  Clock3,
  CheckCircle2,
  FileDown,
  Github,
  Globe,
  LayoutDashboard,
  Linkedin,
  ListChecks,
  LogOut,
  Loader2,
  Pencil,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  ShieldCheck,
  Trash2,
  Upload,
  UserCircle2,
  Video,
  RefreshCw,
  Star,
  Award,
  Code2,
  MapPin,
  Mail,
  Phone,
  Zap,
  TrendingUp,
  ExternalLink,
} from "lucide-react";
import { ATS_THRESHOLD } from "@/data/recruitment";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  completeInterviewMeeting,
  createJob,
  deleteCandidate,
  deleteJob,
  fetchCandidateInterviews,
  saveCandidates,
  updateJob,
  authorizeCandidateForTest,
  getZoomAuthorizationUrl,
  getGoogleCalendarAuthorizationUrl,
  fetchInterviews,
  getMeetingResumeQuestions,
  reportInterviewWarning,
  saveInterviewAnalytics,
  scheduleInterview,
  startInterviewMeeting,
  updateInterview,
  deleteInterview,
  getJobRoundScores,
  deleteRoundScore,
  resetCandidateResults,
} from "@/lib/api";
import type { InterviewMeeting, JobPosting, ResumeCandidate } from "@/types/recruitment";
import PortalInterviewRoom from "@/components/common/PortalInterviewRoom";

type HRDashboardProps = {
  resumes: ResumeCandidate[];
  setResumes: Dispatch<SetStateAction<ResumeCandidate[]>>;
  jobs: JobPosting[];
  setJobs: Dispatch<SetStateAction<JobPosting[]>>;
  onRefresh: () => Promise<void>;
  onLogout: () => void;
};
type InterviewRound = string | { name?: string };
/* ─── colour tokens (60 / 30 / 10 rule) ──────────────────────────────────────
   60 % → white  #FFFFFF  – main surfaces, cards, modal right panel
   30 % → light blue-grey  #E5EDF1  – sidebar bg tint, section headers, rows
   10 % → accent blue-grey #96C2DB  – active nav, badges, buttons, bars
────────────────────────────────────────────────────────────────────────────── */

export default function HRDashboard({
  resumes,
  setResumes,
  jobs,
  setJobs,
  onRefresh,
  onLogout,
}: HRDashboardProps) {
  type CandidateStatusFilter = ResumeCandidate["status"];
  type CandidateSort = "newest" | "oldest" | "best_match" | "highest_ats";

  const [activeResume, setActiveResume] = useState<ResumeCandidate | null>(null);
  const [openResumeModal, setOpenResumeModal] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [lowAtsPromptDismissed, setLowAtsPromptDismissed] = useState(false);
  const [activeMenu, setActiveMenu] = useState<
    "dashboard" | "job-postings" | "my-meetings" | "settings"
  >("dashboard");
  const [searchQuery, setSearchQuery] = useState("");
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [statusFilter, setStatusFilter] = useState<CandidateStatusFilter[]>([
    "pending",
    "selected",
    "interview_completed",
    "rejected",
  ]);
  const [sortOption, setSortOption] = useState<CandidateSort>("newest");
  const [isJobModalOpen, setIsJobModalOpen] = useState(false);
  const [jobModalMode, setJobModalMode] = useState<"create" | "edit">("create");
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [jobTitle, setJobTitle] = useState("");
  const [jobDepartment, setJobDepartment] = useState("Engineering");
  const [jobLocation, setJobLocation] = useState("Remote");
  const [jobWorkType, setJobWorkType] = useState("Full-time");
  const [jobExperienceMin, setJobExperienceMin] = useState("");
  const [jobExperienceMax, setJobExperienceMax] = useState("");
  const [jobSalaryCurrency, setJobSalaryCurrency] = useState("USD");
  const [jobSalaryMin, setJobSalaryMin] = useState("");
  const [jobSalaryMax, setJobSalaryMax] = useState("");
  const [jobApplicationDeadline, setJobApplicationDeadline] = useState("");
  const [jobAts, setJobAts] = useState(85);
  const [jobInterviewRounds, setJobInterviewRounds] = useState<string[]>([
    "Aptitude Round",
    "Verbal Round",
    "Reasoning / Mental Ability",
    "Technical Round (MCQ)",
    "Coding Round"
  ]);
  const [jobFile, setJobFile] = useState<File | null>(null);
  const [jobFileName, setJobFileName] = useState("");
  const [jobBulkFiles, setJobBulkFiles] = useState<File[]>([]);
  const [jobUploadState, setJobUploadState] = useState<
    "idle" | "uploading" | "success"
  >("idle");
  const [jobUploadProgress, setJobUploadProgress] = useState(0);
  const [isJobDropzoneActive, setIsJobDropzoneActive] = useState(false);
  const [candidatesPage, setCandidatesPage] = useState(1);
  const [jobsPage, setJobsPage] = useState(1);
  const [isSavingJob, setIsSavingJob] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [activeModalTab, setActiveModalTab] = useState<
    "overview" | "skills" | "projects" | "results"
  >("overview");
  const [credentialEmail, setCredentialEmail] = useState("hr@hireos.com");
  const [isCredentialsModalOpen, setIsCredentialsModalOpen] = useState(false);
  const [credentialDraftEmail, setCredentialDraftEmail] = useState("hr@hireos.com");
  const [credentialDraftCurrentPassword, setCredentialDraftCurrentPassword] = useState("");
  const [credentialDraftNewPassword, setCredentialDraftNewPassword] = useState("");
  const [credentialDraftConfirmPassword, setCredentialDraftConfirmPassword] = useState("");
  const [isSavingCredentials, setIsSavingCredentials] = useState(false);
  const [atsThresholdSetting, setAtsThresholdSetting] = useState(ATS_THRESHOLD);
  const [autoRejectEnabled, setAutoRejectEnabled] = useState(true);
  const [autoShortlistEnabled, setAutoShortlistEnabled] = useState(true);
  const [zoomConnected, setZoomConnected] = useState(false);
  const [zoomAccountEmail, setZoomAccountEmail] = useState("hr@hireos.com");
  const [googleCalendarConnected, setGoogleCalendarConnected] = useState(false);
  const [googleCalendarAccountEmail, setGoogleCalendarAccountEmail] = useState("hr@hireos.com");
  const [isZoomConnecting, setIsZoomConnecting] = useState(false);
  const [isGoogleCalendarConnecting, setIsGoogleCalendarConnecting] = useState(false);
  const [smtpHost, setSmtpHost] = useState("smtp.gmail.com");
  const [smtpPort, setSmtpPort] = useState("587");
  const [smtpUsername, setSmtpUsername] = useState("hr@hireos.com");
  const [smtpPassword, setSmtpPassword] = useState("");
  const [smtpFromAddress, setSmtpFromAddress] = useState("hr@hireos.com");
  const [isSmtpModalOpen, setIsSmtpModalOpen] = useState(false);
  const [smtpDraftHost, setSmtpDraftHost] = useState("smtp.gmail.com");
  const [smtpDraftPort, setSmtpDraftPort] = useState("587");
  const [smtpDraftUsername, setSmtpDraftUsername] = useState("hr@hireos.com");
  const [smtpDraftPassword, setSmtpDraftPassword] = useState("");
  const [smtpDraftFromAddress, setSmtpDraftFromAddress] = useState("hr@hireos.com");
  const [defaultInterviewDuration, setDefaultInterviewDuration] = useState("30");
  const [interviewBufferTime, setInterviewBufferTime] = useState("5");
  const [companyTimezone, setCompanyTimezone] = useState("UTC");
  const [isControlCenterHydrated, setIsControlCenterHydrated] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isAuthorizingCandidate, setIsAuthorizingCandidate] = useState(false);
  const [authorizationCandidateId, setAuthorizationCandidateId] = useState<string | null>(null);
  const [meetings, setMeetings] = useState<InterviewMeeting[]>([]);
  const [meetingsLoading, setMeetingsLoading] = useState(false);
  const [isSchedulingInterview, setIsSchedulingInterview] = useState(false);
  const [meetingEditOpen, setMeetingEditOpen] = useState(false);
  const [editingMeeting, setEditingMeeting] = useState<InterviewMeeting | null>(null);
  const [editStartLocal, setEditStartLocal] = useState("");
  const [editEndLocal, setEditEndLocal] = useState("");
  const [editTz, setEditTz] = useState("UTC");
  const [isSavingMeetingEdit, setIsSavingMeetingEdit] = useState(false);
  const [deletingMeetingId, setDeletingMeetingId] = useState<string | null>(null);
  const [activePortalMeeting, setActivePortalMeeting] = useState<InterviewMeeting | null>(null);
  const [portalTalkingPoints, setPortalTalkingPoints] = useState<string[]>([]);
  const [openingPortalMeetingId, setOpeningPortalMeetingId] = useState<string | null>(null);
  const jobFileInputRef = useRef<HTMLInputElement | null>(null);
  const jobBulkFileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTimerRef = useRef<number | null>(null);
  const autoCredentialInFlightRef = useRef<Set<string>>(new Set());
  const autoCredentialAttemptedRef = useRef<Set<string>>(new Set());

  // Round scores state for displaying in candidate modal
  const [candidateRoundScores, setCandidateRoundScores] = useState<import("@/lib/api").RoundScore[]>([]);
  const [isLoadingRoundScores, setIsLoadingRoundScores] = useState(false);
  const [candidateInterviewMeetings, setCandidateInterviewMeetings] = useState<InterviewMeeting[]>([]);
  const [isLoadingInterviewAnalytics, setIsLoadingInterviewAnalytics] = useState(false);

  /* ── derived ── */
  const lowAtsResumes = useMemo(
    () =>
      resumes.filter(
        (item) => item.atsScore < atsThresholdSetting && item.status !== "rejected",
      ),
    [resumes, atsThresholdSetting],
  );
  const showRejectPrompt =
    lowAtsResumes.length > 0 && !lowAtsPromptDismissed && !autoRejectEnabled;
  const completedInterviews = resumes.filter(
    (item) => item.status === "interview_completed",
  );

  /* ── handlers ── */
  const openResume = (resume: ResumeCandidate) => {
    setActiveResume(resume);
    setActiveModalTab("overview");
    setOpenResumeModal(true);
  };

  const rejectLowAtsResumes = () => {
    const count = lowAtsResumes.length;
    setResumes((prev) =>
      prev.map((c) =>
        c.atsScore < atsThresholdSetting
          ? { ...c, status: "rejected" as const }
          : c,
      ),
    );
    setLowAtsPromptDismissed(true);
    if (count > 0) toast.success(`${count} low ATS profile(s) rejected.`);
  };

  const keepLowAtsResumes = () => {
    setLowAtsPromptDismissed(true);
    toast.info("Manual review mode enabled for low ATS profiles.");
  };

  const rejectCandidate = (candidateId: string) => {
    const updated = resumes.map((c) =>
      c.id === candidateId ? { ...c, status: "rejected" as const } : c,
    );
    setResumes(updated);
    const upd = updated.find((c) => c.id === candidateId) ?? null;
    setActiveResume(upd);
    if (upd) toast.warning(`${upd.candidateName} marked as rejected.`);
  };

  const moveCandidateToApplied = (candidateId: string) => {
    const updated = resumes.map((c) =>
      c.id === candidateId ? { ...c, status: "pending" as const } : c,
    );
    setResumes(updated);
    const upd = updated.find((c) => c.id === candidateId) ?? null;
    setActiveResume(upd);
    if (upd) toast.success(`${upd.candidateName} moved back to applied.`);
  };

  const deleteApplication = async (candidateId: string) => {
    const target = resumes.find((c) => c.id === candidateId);
    const name = target?.candidateName ?? "this candidate";
    if (
      !window.confirm(
        `Delete application for ${name}? This action cannot be undone.`,
      )
    )
      return;
    const filtered = resumes.filter((c) => c.id !== candidateId);
    try {
      await deleteCandidate(candidateId);
      setResumes(filtered);
      if (activeResume?.id === candidateId) {
        setActiveResume(null);
        setOpenResumeModal(false);
      }
      toast.info(`Application deleted for ${name}.`);
    } catch (error) {
      const statusCode =
        typeof error === "object" &&
          error !== null &&
          "response" in error &&
          typeof (error as { response?: { status?: number } }).response
            ?.status === "number"
          ? (error as { response?: { status?: number } }).response?.status
          : undefined;
      if (statusCode === 404) {
        try {
          await saveCandidates(filtered);
          setResumes(filtered);
          if (activeResume?.id === candidateId) {
            setActiveResume(null);
            setOpenResumeModal(false);
          }
          toast.info(`Application deleted for ${name}.`);
          return;
        } catch {
          toast.error("Delete endpoint unavailable and fallback sync failed.");
          return;
        }
      }
      toast.error("Unable to delete application right now.");
    }
  };

  const resetJobModalState = () => {
    if (uploadTimerRef.current !== null) {
      window.clearInterval(uploadTimerRef.current);
      uploadTimerRef.current = null;
    }
    setJobTitle("");
    setJobDepartment("Engineering");
    setJobLocation("Remote");
    setJobWorkType("Full-time");
    setJobExperienceMin("");
    setJobExperienceMax("");
    setJobSalaryCurrency("USD");
    setJobSalaryMin("");
    setJobSalaryMax("");
    setJobApplicationDeadline("");
    setJobAts(85);
    setJobInterviewRounds([
      "Aptitude Round",
      "Verbal Round",
      "Reasoning / Mental Ability",
      "Technical Round (MCQ)",
      "Coding Round"
    ]);
    setJobFile(null);
    setJobFileName("");
    setJobBulkFiles([]);
    setJobUploadState("idle");
    setJobUploadProgress(0);
    setIsJobDropzoneActive(false);
    setEditingJobId(null);
    setJobModalMode("create");
    if (jobBulkFileInputRef.current) {
      jobBulkFileInputRef.current.value = "";
    }
  };

  const authorizeCandidate = async () => {
    if (!authorizationCandidateId) return;

    setIsAuthorizingCandidate(true);
    try {
      const result = await authorizeCandidateForTest(authorizationCandidateId, {
        smtpHost,
        smtpPort,
        smtpUsername,
        smtpPassword,
        smtpFromAddress,
      });
      if (result.success) {
        const updated = resumes.map((c) =>
          c.id === authorizationCandidateId
            ? { ...c, authorizationStatus: "authorized" as const }
            : c
        );
        setResumes(updated);
        const updated_candidate = updated.find((c) => c.id === authorizationCandidateId);
        if (updated_candidate) {
          setActiveResume(updated_candidate);
        }
        setIsSettingsModalOpen(false);
        toast.success(
          result.password
            ? `Authorization email sent to ${result.email}. Password: ${result.password}`
            : result.message
        );
      } else {
        toast.error(result.message || "Failed to authorize candidate");
      }
    } catch (err) {
      console.error("Authorization error:", err);
      toast.error("Failed to authorize candidate. Check backend SMTP configuration.");
    } finally {
      setIsAuthorizingCandidate(false);
    }
  };

  const openSettingsModal = (candidateId: string) => {
    setAuthorizationCandidateId(candidateId);
    setIsSettingsModalOpen(true);
  };

  const openCreateJobModal = () => {
    resetJobModalState();
    setJobModalMode("create");
    setIsJobModalOpen(true);
  };

  const isPdfFile = (file: File) =>
    file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

  const MAX_JD_FILE_SIZE_BYTES = 5 * 1024 * 1024;
  const MAX_BULK_RESUME_FILE_SIZE_BYTES = 25 * 1024 * 1024;

  const isBulkResumeFile = (file: File) => {
    const name = file.name.toLowerCase();
    return (
      name.endsWith(".zip") ||
      name.endsWith(".pdf") ||
      name.endsWith(".txt") ||
      file.type === "application/zip" ||
      file.type === "application/pdf" ||
      file.type === "text/plain"
    );
  };

  const clearUploadTimer = () => {
    if (uploadTimerRef.current !== null) {
      window.clearInterval(uploadTimerRef.current);
      uploadTimerRef.current = null;
    }
  };

  const resetSelectedJobFile = () => {
    clearUploadTimer();
    setJobUploadState("idle");
    setJobUploadProgress(0);
    setJobFile(null);
    setJobFileName("");
    if (jobFileInputRef.current) {
      jobFileInputRef.current.value = "";
    }
  };

  const resetSelectedBulkResumeFiles = () => {
    setJobBulkFiles([]);
    if (jobBulkFileInputRef.current) {
      jobBulkFileInputRef.current.value = "";
    }
  };

  const handleBulkResumeSelect = (files?: FileList | null) => {
    const selectedFiles = Array.from(files ?? []);
    if (!selectedFiles.length) return;

    const invalidFile = selectedFiles.find((file) => !isBulkResumeFile(file));
    if (invalidFile) {
      toast.error("Bulk resumes must be PDF, TXT, or ZIP files.");
      return;
    }

    const oversizedFile = selectedFiles.find(
      (file) => file.size > MAX_BULK_RESUME_FILE_SIZE_BYTES,
    );
    if (oversizedFile) {
      toast.error("Each bulk resume file must be 25MB or smaller.");
      return;
    }

    setJobBulkFiles(selectedFiles);
  };

  const beginSimulatedUpload = (file: File) => {
    clearUploadTimer();
    setJobFile(file);
    setJobFileName(file.name);
    setJobUploadState("uploading");
    setJobUploadProgress(0);

    let progress = 0;
    uploadTimerRef.current = window.setInterval(() => {
      progress = Math.min(progress + Math.floor(Math.random() * 18) + 9, 100);
      setJobUploadProgress(progress);

      if (progress >= 100) {
        clearUploadTimer();
        setJobUploadState("success");
      }
    }, 160);
  };

  const handleJobFileSelect = (file?: File | null) => {
    if (!file) return;
    if (!isPdfFile(file)) {
      toast.error("Please upload a PDF file.");
      return;
    }
    if (file.size > MAX_JD_FILE_SIZE_BYTES) {
      toast.error("PDF must be 5MB or smaller.");
      return;
    }
    beginSimulatedUpload(file);
  };

  const startEditJob = (job: JobPosting) => {
    resetJobModalState();
    setJobModalMode("edit");
    setEditingJobId(job.id);
    setJobTitle(job.title);
    setJobDepartment(job.department || "Engineering");
    setJobLocation(job.location || "Remote");
    setJobWorkType(job.workType || "Full-time");
    setJobExperienceMin(
      typeof job.experienceMin === "number" ? String(job.experienceMin) : "",
    );
    setJobExperienceMax(
      typeof job.experienceMax === "number" ? String(job.experienceMax) : "",
    );
    setJobSalaryCurrency(job.salaryCurrency || "USD");
    setJobSalaryMin(typeof job.salaryMin === "number" ? String(job.salaryMin) : "");
    setJobSalaryMax(typeof job.salaryMax === "number" ? String(job.salaryMax) : "");
    setJobApplicationDeadline(job.applicationDeadline || "");
    setJobAts(typeof job.requiredAts === "number" ? job.requiredAts : 85);
    setJobInterviewRounds(
      job.interviewRounds?.length
        ? job.interviewRounds.map((r: InterviewRound) =>
          typeof r === "string" ? r : r.name || String(r)
        )
        : [
          "Aptitude Round",
          "Verbal Round",
          "Reasoning / Mental Ability",
          "Technical Round (MCQ)",
          "Coding Round"
        ]
    );
    setJobFileName(job.jdFileName);
    setJobUploadState("success");
    setJobUploadProgress(100);
    setIsJobModalOpen(true);
  };

  const saveJob = async () => {
    if (!jobTitle.trim()) {
      toast.error("Please provide the job role.");
      return;
    }
    if (jobUploadState === "uploading") {
      toast.info("Please wait for the file upload to complete.");
      return;
    }
    if (jobModalMode === "create" && !jobFile) {
      toast.error("Please upload a JD PDF file.");
      return;
    }
    const experienceMinValue =
      jobExperienceMin.trim() === "" ? null : Number.parseInt(jobExperienceMin, 10);
    const experienceMaxValue =
      jobExperienceMax.trim() === "" ? null : Number.parseInt(jobExperienceMax, 10);
    if (
      experienceMinValue !== null &&
      experienceMaxValue !== null &&
      experienceMinValue > experienceMaxValue
    ) {
      toast.error("Experience Min cannot be greater than Experience Max.");
      return;
    }
    const salaryMinValue =
      jobSalaryMin.trim() === "" ? null : Number.parseInt(jobSalaryMin, 10);
    const salaryMaxValue =
      jobSalaryMax.trim() === "" ? null : Number.parseInt(jobSalaryMax, 10);
    if (
      salaryMinValue !== null &&
      salaryMaxValue !== null &&
      salaryMinValue > salaryMaxValue
    ) {
      toast.error("Salary Min cannot be greater than Salary Max.");
      return;
    }

    setIsSavingJob(true);
    try {
      if (jobModalMode === "create") {
        const created = await createJob({
          title: jobTitle.trim(),
          department: jobDepartment.trim() || "Engineering",
          location: jobLocation.trim() || "Remote",
          workType: jobWorkType,
          experienceMin: experienceMinValue,
          experienceMax: experienceMaxValue,
          salaryCurrency: jobSalaryCurrency.trim() || null,
          salaryMin: salaryMinValue,
          salaryMax: salaryMaxValue,
          applicationDeadline: jobApplicationDeadline || null,
          requiredAts: jobAts || atsThresholdSetting,
          jdFile: jobFile as File,
          bulkResumes: jobBulkFiles,
          interviewRounds: jobInterviewRounds,
        });
        setJobs((prev) => [created, ...prev]);
        toast.success(`Job role added: ${created.title}`);
      } else if (editingJobId) {
        const updated = await updateJob({
          jobId: editingJobId,
          title: jobTitle.trim(),
          department: jobDepartment.trim() || "Engineering",
          location: jobLocation.trim() || "Remote",
          workType: jobWorkType,
          experienceMin: experienceMinValue,
          experienceMax: experienceMaxValue,
          salaryCurrency: jobSalaryCurrency.trim() || null,
          salaryMin: salaryMinValue,
          salaryMax: salaryMaxValue,
          applicationDeadline: jobApplicationDeadline || null,
          requiredAts: jobAts || atsThresholdSetting,
          jdFile: jobFile,
          bulkResumes: jobBulkFiles,
          interviewRounds: jobInterviewRounds,
        });
        setJobs((prev) =>
          prev.map((j) => (j.id === editingJobId ? updated : j)),
        );
        toast.success(`Job role updated: ${updated.title}`);
      }
      setIsJobModalOpen(false);
      resetJobModalState();
    } catch (error) {
      const backendMessage =
        typeof error === "object" &&
          error !== null &&
          "response" in error &&
          typeof (
            error as { response?: { data?: { detail?: string } } }
          ).response?.data?.detail === "string"
          ? (error as { response?: { data?: { detail?: string } } }).response
            ?.data?.detail
          : null;
      toast.error(backendMessage ?? "Unable to save job role.");
    } finally {
      setIsSavingJob(false);
    }
  };

  const deleteJobRole = async (jobId: string) => {
    const target = jobs.find((j) => j.id === jobId);
    try {
      await deleteJob(jobId);
      setJobs((prev) => prev.filter((j) => j.id !== jobId));
      if (editingJobId === jobId) {
        setIsJobModalOpen(false);
        resetJobModalState();
      }
      toast.info(
        target ? `Deleted job role: ${target.title}` : "Job role deleted.",
      );
    } catch {
      toast.error("Unable to delete job role.");
    }
  };

  useEffect(() => {
    return () => clearUploadTimer();
  }, []);

  useEffect(() => {
    const raw = localStorage.getItem("hireos-hr-credentials");
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as { email?: string };
      if (parsed.email) {
        setCredentialEmail(parsed.email);
      }
    } catch {
      // Ignore invalid local storage payload and keep defaults.
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const zoomStatus = params.get("zoom_status");
    const googleCalendarStatus = params.get("google_calendar_status");
    const hasOAuthStatus = Boolean(zoomStatus || googleCalendarStatus);
    if (!hasOAuthStatus) return;

    if (zoomStatus) {
      setIsZoomConnecting(false);
      if (zoomStatus === "connected") {
        const email = params.get("zoom_email");
        setZoomConnected(true);
        if (email) {
          setZoomAccountEmail(email);
        }
        try {
          const raw = localStorage.getItem("hireos-hr-control-center");
          const parsed = raw
            ? (JSON.parse(raw) as Record<string, unknown>)
            : {};
          localStorage.setItem(
            "hireos-hr-control-center",
            JSON.stringify({
              ...parsed,
              zoomConnected: true,
              zoomAccountEmail: email ?? "hr@hireos.com",
            }),
          );
        } catch {
          // Ignore local storage write failures.
        }
        toast.success(
          email
            ? `Zoom connected as ${email}.`
            : "Zoom connected successfully.",
        );
      } else if (zoomStatus === "error") {
        const message = params.get("zoom_error") ?? "zoom_oauth_failed";
        try {
          const raw = localStorage.getItem("hireos-hr-control-center");
          const parsed = raw
            ? (JSON.parse(raw) as Record<string, unknown>)
            : {};
          localStorage.setItem(
            "hireos-hr-control-center",
            JSON.stringify({
              ...parsed,
              zoomConnected: false,
            }),
          );
        } catch {
          // Ignore local storage write failures.
        }
        toast.error(`Zoom connection failed: ${message}`);
      }
    }

    if (googleCalendarStatus) {
      setIsGoogleCalendarConnecting(false);
      if (googleCalendarStatus === "connected") {
        const email = params.get("google_calendar_email");
        setGoogleCalendarConnected(true);
        if (email) {
          setGoogleCalendarAccountEmail(email);
        }
        try {
          const raw = localStorage.getItem("hireos-hr-control-center");
          const parsed = raw
            ? (JSON.parse(raw) as Record<string, unknown>)
            : {};
          localStorage.setItem(
            "hireos-hr-control-center",
            JSON.stringify({
              ...parsed,
              googleCalendarConnected: true,
              googleCalendarAccountEmail: email ?? "hr@hireos.com",
            }),
          );
        } catch {
          // Ignore local storage write failures.
        }
        toast.success(
          email
            ? `Google Calendar connected as ${email}.`
            : "Google Calendar connected successfully.",
        );
      } else if (googleCalendarStatus === "error") {
        const message =
          params.get("google_calendar_error") ?? "google_calendar_oauth_failed";
        try {
          const raw = localStorage.getItem("hireos-hr-control-center");
          const parsed = raw
            ? (JSON.parse(raw) as Record<string, unknown>)
            : {};
          localStorage.setItem(
            "hireos-hr-control-center",
            JSON.stringify({
              ...parsed,
              googleCalendarConnected: false,
            }),
          );
        } catch {
          // Ignore local storage write failures.
        }
        toast.error(`Google Calendar connection failed: ${message}`);
      }
    }

    params.delete("zoom_status");
    params.delete("zoom_email");
    params.delete("zoom_error");
    params.delete("google_calendar_status");
    params.delete("google_calendar_email");
    params.delete("google_calendar_error");
    const nextQuery = params.toString();
    const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""
      }${window.location.hash}`;
    window.history.replaceState({}, "", nextUrl);
  }, []);

  useEffect(() => {
    const raw = localStorage.getItem("hireos-hr-control-center");
    try {
      if (raw) {
        const parsed = JSON.parse(raw) as {
          atsThreshold?: number;
          autoRejectEnabled?: boolean;
          autoShortlistEnabled?: boolean;
          zoomConnected?: boolean;
          zoomAccountEmail?: string;
          googleCalendarConnected?: boolean;
          googleCalendarAccountEmail?: string;
          smtpHost?: string;
          smtpPort?: string;
          smtpUsername?: string;
          smtpPassword?: string;
          smtpFromAddress?: string;
          defaultInterviewDuration?: string;
          interviewBufferTime?: string;
          companyTimezone?: string;
        };
        if (typeof parsed.atsThreshold === "number") {
          setAtsThresholdSetting(Math.min(100, Math.max(0, parsed.atsThreshold)));
        }
        if (typeof parsed.autoRejectEnabled === "boolean") {
          setAutoRejectEnabled(parsed.autoRejectEnabled);
        }
        if (typeof parsed.autoShortlistEnabled === "boolean") {
          setAutoShortlistEnabled(parsed.autoShortlistEnabled);
        }
        if (typeof parsed.zoomConnected === "boolean") {
          setZoomConnected(parsed.zoomConnected);
        }
        if (typeof parsed.zoomAccountEmail === "string") {
          setZoomAccountEmail(parsed.zoomAccountEmail);
        }
        if (typeof parsed.googleCalendarConnected === "boolean") {
          setGoogleCalendarConnected(parsed.googleCalendarConnected);
        }
        if (typeof parsed.googleCalendarAccountEmail === "string") {
          setGoogleCalendarAccountEmail(parsed.googleCalendarAccountEmail);
        }
        if (typeof parsed.smtpHost === "string") {
          setSmtpHost(parsed.smtpHost);
        }
        if (typeof parsed.smtpPort === "string") {
          setSmtpPort(parsed.smtpPort);
        }
        if (typeof parsed.smtpUsername === "string") {
          setSmtpUsername(parsed.smtpUsername);
        }
        if (typeof parsed.smtpPassword === "string") {
          setSmtpPassword(parsed.smtpPassword);
        }
        if (typeof parsed.smtpFromAddress === "string") {
          setSmtpFromAddress(parsed.smtpFromAddress);
        }
        if (typeof parsed.defaultInterviewDuration === "string") {
          setDefaultInterviewDuration(parsed.defaultInterviewDuration);
        }
        if (typeof parsed.interviewBufferTime === "string") {
          setInterviewBufferTime(parsed.interviewBufferTime);
        }
        if (typeof parsed.companyTimezone === "string") {
          setCompanyTimezone(parsed.companyTimezone);
        }
      }
    } catch {
      // Ignore malformed local storage payload.
    } finally {
      setIsControlCenterHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!isControlCenterHydrated) return;
    localStorage.setItem(
      "hireos-hr-control-center",
      JSON.stringify({
        atsThreshold: atsThresholdSetting,
        autoRejectEnabled,
        autoShortlistEnabled,
        zoomConnected,
        zoomAccountEmail,
        googleCalendarConnected,
        googleCalendarAccountEmail,
        smtpHost,
        smtpPort,
        smtpUsername,
        smtpPassword,
        smtpFromAddress,
        defaultInterviewDuration,
        interviewBufferTime,
        companyTimezone,
      }),
    );
  }, [
    atsThresholdSetting,
    autoRejectEnabled,
    autoShortlistEnabled,
    zoomConnected,
    zoomAccountEmail,
    googleCalendarConnected,
    googleCalendarAccountEmail,
    smtpHost,
    smtpPort,
    smtpUsername,
    smtpPassword,
    smtpFromAddress,
    defaultInterviewDuration,
    interviewBufferTime,
    companyTimezone,
    isControlCenterHydrated,
  ]);

  useEffect(() => {
    if (!autoRejectEnabled) return;

    setResumes((prev) => {
      let hasChanges = false;
      const next = prev.map((candidate) => {
        if (candidate.atsScore < atsThresholdSetting && candidate.status !== "rejected") {
          hasChanges = true;
          return { ...candidate, status: "rejected" as const };
        }
        return candidate;
      });

      return hasChanges ? next : prev;
    });
  }, [autoRejectEnabled, atsThresholdSetting, setResumes]);

  useEffect(() => {
    if (!autoShortlistEnabled) {
      autoCredentialInFlightRef.current.clear();
      autoCredentialAttemptedRef.current.clear();
      return;
    }

    const eligibleCandidates = resumes.filter(
      (candidate) =>
        candidate.atsScore >= atsThresholdSetting &&
        candidate.status !== "rejected" &&
        candidate.authorizationStatus === "pending" &&
        !autoCredentialInFlightRef.current.has(candidate.id) &&
        !autoCredentialAttemptedRef.current.has(candidate.id),
    );

    if (eligibleCandidates.length === 0) return;

    let cancelled = false;

    const runAutoCredentialGeneration = async () => {
      for (const candidate of eligibleCandidates) {
        if (cancelled) break;

        autoCredentialInFlightRef.current.add(candidate.id);
        autoCredentialAttemptedRef.current.add(candidate.id);

        try {
          const result = await authorizeCandidateForTest(candidate.id, {
            smtpHost,
            smtpPort,
            smtpUsername,
            smtpPassword,
            smtpFromAddress,
          });

          if (result.success) {
            setResumes((prev) =>
              prev.map((item) =>
                item.id === candidate.id
                  ? { ...item, authorizationStatus: "authorized" as const }
                  : item,
              ),
            );
            toast.success(`Credentials generated for ${candidate.candidateName}.`);
          } else {
            toast.error(
              result.message ||
              `Unable to auto-generate credentials for ${candidate.candidateName}.`,
            );
          }
        } catch {
          toast.error(`Unable to auto-generate credentials for ${candidate.candidateName}.`);
        } finally {
          autoCredentialInFlightRef.current.delete(candidate.id);
        }
      }
    };

    void runAutoCredentialGeneration();

    return () => {
      cancelled = true;
    };
  }, [
    autoShortlistEnabled,
    resumes,
    smtpHost,
    smtpPort,
    smtpUsername,
    smtpPassword,
    smtpFromAddress,
    setResumes,
    atsThresholdSetting,
  ]);

  const openCredentialsModal = () => {
    setCredentialDraftEmail(credentialEmail);
    setCredentialDraftCurrentPassword("");
    setCredentialDraftNewPassword("");
    setCredentialDraftConfirmPassword("");
    setIsCredentialsModalOpen(true);
  };

  const closeCredentialsModal = () => {
    setIsCredentialsModalOpen(false);
  };

  const saveCredentials = async () => {
    const trimmedEmail = credentialDraftEmail.trim();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      toast.error("Please provide a valid email address.");
      return;
    }

    if (
      credentialDraftNewPassword ||
      credentialDraftConfirmPassword ||
      credentialDraftCurrentPassword
    ) {
      if (!credentialDraftCurrentPassword) {
        toast.error("Please enter your current password.");
        return;
      }
      if (credentialDraftNewPassword.length < 8) {
        toast.error("New password must be at least 8 characters.");
        return;
      }
      if (credentialDraftNewPassword !== credentialDraftConfirmPassword) {
        toast.error("New password and confirm password must match.");
        return;
      }
    }

    setIsSavingCredentials(true);
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 500));
      localStorage.setItem(
        "hireos-hr-credentials",
        JSON.stringify({
          email: trimmedEmail,
          passwordUpdatedAt: new Date().toISOString(),
        }),
      );
      setCredentialEmail(trimmedEmail);
      setCredentialDraftCurrentPassword("");
      setCredentialDraftNewPassword("");
      setCredentialDraftConfirmPassword("");
      setIsCredentialsModalOpen(false);
      toast.success("Credentials updated successfully.");
    } catch {
      toast.error("Unable to update credentials right now.");
    } finally {
      setIsSavingCredentials(false);
    }
  };

  const connectZoom = async () => {
    setIsZoomConnecting(true);
    try {
      const payload = await getZoomAuthorizationUrl();
      if (!payload.authorization_url) {
        setIsZoomConnecting(false);
        toast.error("Unable to start Zoom OAuth flow.");
        return;
      }
      window.location.href = payload.authorization_url;
    } catch {
      setIsZoomConnecting(false);
      toast.error("Unable to connect Zoom right now.");
    }
  };

  const disconnectZoom = () => {
    setZoomConnected(false);
    setZoomAccountEmail("hr@hireos.com");
    toast.info("Zoom account disconnected.");
  };

  const connectGoogleCalendar = async () => {
    setIsGoogleCalendarConnecting(true);
    try {
      const payload = await getGoogleCalendarAuthorizationUrl();
      if (!payload.authorization_url) {
        setIsGoogleCalendarConnecting(false);
        toast.error("Unable to start Google Calendar OAuth flow.");
        return;
      }
      window.location.href = payload.authorization_url;
    } catch {
      setIsGoogleCalendarConnecting(false);
      toast.error("Unable to connect Google Calendar right now.");
    }
  };

  const disconnectGoogleCalendar = () => {
    setGoogleCalendarConnected(false);
    setGoogleCalendarAccountEmail("hr@hireos.com");
    toast.info("Google Calendar disconnected.");
  };

  const openSmtpModal = () => {
    setSmtpDraftHost(smtpHost);
    setSmtpDraftPort(smtpPort);
    setSmtpDraftUsername(smtpUsername);
    setSmtpDraftPassword(smtpPassword);
    setSmtpDraftFromAddress(smtpFromAddress);
    setIsSmtpModalOpen(true);
  };

  const closeSmtpModal = () => {
    setIsSmtpModalOpen(false);
  };

  const saveSmtpConfiguration = () => {
    if (
      !smtpDraftHost.trim() ||
      !smtpDraftPort.trim() ||
      !smtpDraftUsername.trim() ||
      !smtpDraftFromAddress.trim()
    ) {
      toast.error("Complete SMTP host, port, username, and from address first.");
      return;
    }

    setSmtpHost(smtpDraftHost.trim());
    setSmtpPort(smtpDraftPort.trim());
    setSmtpUsername(smtpDraftUsername.trim());
    setSmtpPassword(smtpDraftPassword);
    setSmtpFromAddress(smtpDraftFromAddress.trim());
    setIsSmtpModalOpen(false);
    toast.success("SMTP configuration updated.");
  };

  const resetPipelineData = () => {
    const confirmation = window.confirm(
      "Reset pipeline and clear all current candidate data? This cannot be undone.",
    );
    if (!confirmation) return;

    setResumes([]);
    setActiveResume(null);
    setOpenResumeModal(false);
    toast.warning("Pipeline reset complete. Candidate data cleared.");
  };

  const deleteWorkspace = () => {
    const typed = window.prompt(
      'Type DELETE to permanently remove this workspace data.',
    );
    if (typed !== "DELETE") {
      toast.info("Workspace deletion cancelled.");
      return;
    }

    setResumes([]);
    setJobs([]);
    localStorage.removeItem("hireos-hr-control-center");
    localStorage.removeItem("hireos-hr-credentials");
    toast.error("Workspace deleted.");
    onLogout();
  };

  const timezoneOptions = [
    "UTC",
    "America/New_York",
    "America/Chicago",
    "America/Denver",
    "America/Los_Angeles",
    "Europe/London",
    "Europe/Berlin",
    "Asia/Kolkata",
    "Asia/Singapore",
    "Asia/Tokyo",
    "Australia/Sydney",
  ];

  const CARDS_PER_PAGE = 6;

  const totalJobPages = Math.max(1, Math.ceil(jobs.length / CARDS_PER_PAGE));
  const paginatedJobs = useMemo(() => {
    const start = (jobsPage - 1) * CARDS_PER_PAGE;
    return jobs.slice(start, start + CARDS_PER_PAGE);
  }, [jobs, jobsPage]);

  useEffect(() => {
    setJobsPage((prev) => Math.min(prev, totalJobPages));
  }, [totalJobPages]);

  /* ── filtered / sorted candidates ── */
  const filteredResumes = useMemo(() => {
    return resumes.filter((r) => {
      const q = searchQuery.trim().toLowerCase();
      const hay = `${r.candidateName} ${r.jobRole} ${r.email}`.toLowerCase();
      return (
        (!q || hay.includes(q)) &&
        statusFilter.includes(r.status)
      );
    });
  }, [resumes, searchQuery, statusFilter]);

  const groupedResumes = useMemo(() => {
    const jobOrder = new Map(jobs.map((j, i) => [j.title.toLowerCase(), i]));
    const resumeOrder = new Map(resumes.map((r, i) => [r.id, i]));
    const sorted = [...filteredResumes].sort((a, b) => {
      const aO =
        jobOrder.get(a.jobRole.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
      const bO =
        jobOrder.get(b.jobRole.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
      if (aO !== bO) return aO - bO;
      if (a.jobRole !== b.jobRole) return a.jobRole.localeCompare(b.jobRole);
      if (a.status !== b.status) {
        const ord: Record<ResumeCandidate["status"], number> = {
          pending: 0,
          selected: 1,
          interview_completed: 2,
          rejected: 3,
        };
        return ord[a.status] - ord[b.status];
      }
      if (sortOption === "best_match" && a.suitability !== b.suitability)
        return b.suitability - a.suitability;
      if (sortOption === "highest_ats" && a.atsScore !== b.atsScore)
        return b.atsScore - a.atsScore;
      if (sortOption === "newest")
        return (resumeOrder.get(b.id) ?? 0) - (resumeOrder.get(a.id) ?? 0);
      if (sortOption === "oldest")
        return (resumeOrder.get(a.id) ?? 0) - (resumeOrder.get(b.id) ?? 0);
      return a.candidateName.localeCompare(b.candidateName);
    });
    const grouped = new Map<string, ResumeCandidate[]>();
    for (const r of sorted) {
      const bucket = grouped.get(r.jobRole) ?? [];
      bucket.push(r);
      grouped.set(r.jobRole, bucket);
    }
    return Array.from(grouped.entries()).map(([jobRole, candidates]) => ({
      jobRole,
      candidates,
      requiredAts: jobs.find(
        (j) => j.title.toLowerCase() === jobRole.toLowerCase(),
      )?.requiredAts,
    }));
  }, [filteredResumes, jobs, resumes, sortOption]);

  const sortedCandidates = useMemo(
    () => groupedResumes.flatMap((g) => g.candidates),
    [groupedResumes],
  );

  const totalCandidatePages = Math.max(
    1,
    Math.ceil(sortedCandidates.length / CARDS_PER_PAGE),
  );

  const paginatedCandidates = useMemo(() => {
    const start = (candidatesPage - 1) * CARDS_PER_PAGE;
    return sortedCandidates.slice(start, start + CARDS_PER_PAGE);
  }, [sortedCandidates, candidatesPage]);

  useEffect(() => {
    setCandidatesPage((prev) => Math.min(prev, totalCandidatePages));
  }, [totalCandidatePages]);

  useEffect(() => {
    setCandidatesPage(1);
  }, [searchQuery, statusFilter, sortOption]);

  const toggleStatusFilter = (
    status: CandidateStatusFilter,
    shouldEnable: boolean,
  ) => {
    setStatusFilter((prev) => {
      if (shouldEnable) {
        if (prev.includes(status)) return prev;
        return [...prev, status];
      }
      return prev.filter((s) => s !== status);
    });
  };

  const setAllStatusFilters = (enabled: boolean) => {
    if (enabled) {
      setStatusFilter(["pending", "selected", "interview_completed", "rejected"]);
      return;
    }
    setStatusFilter([]);
  };

  const allStatusesSelected = statusFilter.length === 4;

  const suggestionPool = useMemo(() => {
    const pool = new Set<string>();
    for (const j of jobs) pool.add(j.title);
    for (const r of resumes) {
      pool.add(r.candidateName);
      pool.add(r.jobRole);
    }
    return Array.from(pool);
  }, [jobs, resumes]);

  const searchSuggestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return suggestionPool
      .filter((e) => e.toLowerCase().includes(q) && e.toLowerCase() !== q)
      .slice(0, 6);
  }, [searchQuery, suggestionPool]);

  const showSearchSuggestions =
    isSearchFocused &&
    searchQuery.trim().length > 0 &&
    searchSuggestions.length > 0;

  /* ── label / style helpers ── */
  const getStatusLabel = (s: ResumeCandidate["status"]) => {
    if (s === "selected") return "Scheduled";
    if (s === "interview_completed") return "Completed";
    if (s === "rejected") return "Rejected";
    return "Applied";
  };

  const getStatusBadgeClass = (s: ResumeCandidate["status"]) => {
    if (s === "selected")
      return "border border-amber-200 bg-amber-50 text-amber-700";
    if (s === "interview_completed")
      return "border border-emerald-300 bg-emerald-50 text-emerald-700";
    if (s === "rejected") return "border border-red-200 bg-red-50 text-red-600";
    return "border border-slate-200 bg-slate-100 text-slate-600";
  };

  /* colour tokens for a numeric score */
  const scoreTokens = (score: number) => {
    if (score >= 85)
      return {
        bar: "bg-emerald-500",
        text: "text-emerald-700",
        bg: "bg-emerald-50",
        border: "border-emerald-200",
        label: "text-emerald-600",
      };
    if (score >= 70)
      return {
        bar: "bg-[#96C2DB]",
        text: "text-[#2a6080]",
        bg: "bg-[#E5EDF1]",
        border: "border-[#96C2DB]",
        label: "text-[#2a6080]",
      };
    if (score >= 50)
      return {
        bar: "bg-amber-400",
        text: "text-amber-700",
        bg: "bg-amber-50",
        border: "border-amber-300",
        label: "text-amber-600",
      };
    return {
      bar: "bg-red-400",
      text: "text-red-700",
      bg: "bg-red-50",
      border: "border-red-300",
      label: "text-red-600",
    };
  };

  const formatSubtitle = (summary?: string) => {
    if (!summary) return null;
    const norm = summary.replace(/\s+/g, " ").trim();
    const base = norm
      .replace(/dob\s*:\s*\d{4}-\d{2}-\d{2}/gi, "")
      .replace(/gender\s*:\s*[a-z]+/gi, "")
      .replace(/\s{2,}/g, " ")
      .trim()
      .replace(/^i\s+am\s+(a\s+|an\s+)?/i, "")
      .trim();
    if (!base) return null;
    return base.charAt(0).toUpperCase() + base.slice(1).toLowerCase();
  };

  const extractCandidateMeta = (summary?: string) => {
    if (!summary) return null;
    const norm = summary.replace(/\s+/g, " ").trim();
    const dob = norm.match(/dob\s*:\s*(\d{4})-(\d{2})-(\d{2})/i);
    const gender = norm.match(/gender\s*:\s*([a-z]+)/i);
    const parts: string[] = [];

    if (gender) {
      const g = gender[1].toLowerCase();
      parts.push(g.charAt(0).toUpperCase() + g.slice(1));
    }

    if (dob) {
      const d = new Date(`${dob[1]}-${dob[2]}-01T00:00:00Z`);
      if (!Number.isNaN(d.getTime())) {
        parts.push(
          `Born ${d.toLocaleString("en-US", { month: "short" })} ${dob[1]}`,
        );
      }
    }

    return parts.length ? parts.join(" · ") : null;
  };

  const handleMenuNavigation = (
    menu: "dashboard" | "job-postings" | "my-meetings" | "settings",
  ) => {
    setActiveMenu(menu);
    setIsMobileMenuOpen(false);
  };

  const handleLogout = () => {
    setIsMobileMenuOpen(false);
    onLogout();
  };

  const handleRefreshRecords = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await onRefresh();
      toast.success("Records refreshed.");
    } catch {
      toast.error("Unable to refresh records right now.");
    } finally {
      setIsRefreshing(false);
    }
  };

  const loadMeetings = useCallback(async () => {
    setMeetingsLoading(true);
    try {
      const items = await fetchInterviews();
      setMeetings(items);
    } catch {
      toast.error("Could not load meetings.");
    } finally {
      setMeetingsLoading(false);
    }
  }, []);

  const openPortalInterviewRoom = async (meeting: InterviewMeeting) => {
    if (openingPortalMeetingId) {
      return;
    }

    setOpeningPortalMeetingId(meeting.id);
    try {
      await startInterviewMeeting(meeting.id);
      const questions = await getMeetingResumeQuestions(meeting.id);
      const points = Array.isArray(questions.questions)
        ? questions.questions
            .map((q) => {
              if (typeof q === "object" && q !== null && "question" in q) {
                return String((q as { question: unknown }).question);
              }
              return "";
            })
            .filter(Boolean)
            .slice(0, 8)
        : [];

      setPortalTalkingPoints(points);
      setActivePortalMeeting(meeting);
    } catch {
      toast.error("Could not start portal interview room.");
    } finally {
      setOpeningPortalMeetingId(null);
    }
  };

  const closePortalInterviewRoom = async () => {
    if (activePortalMeeting) {
      try {
        await completeInterviewMeeting(activePortalMeeting.id);
      } catch {
        // Ignore close completion failures.
      }
    }
    setActivePortalMeeting(null);
    setPortalTalkingPoints([]);
    void loadMeetings();
  };

  useEffect(() => {
    if (activeMenu === "my-meetings") {
      void loadMeetings();
    }
  }, [activeMenu, loadMeetings]);

  useEffect(() => {
    if (!activeResume || activeModalTab !== "results") {
      setCandidateRoundScores([]);
      setCandidateInterviewMeetings([]);
      return;
    }

    const fetchResultsAndAnalytics = async () => {
      setIsLoadingRoundScores(true);
      setIsLoadingInterviewAnalytics(true);
      try {
        const job = jobs.find((j) => j.title.toLowerCase() === activeResume.jobRole.toLowerCase());
        const [scores, meetings] = await Promise.all([
          job ? getJobRoundScores(job.id) : Promise.resolve([]),
          fetchCandidateInterviews(activeResume.id),
        ]);

        const candidateScores = scores.filter((s) => s.candidateId === activeResume.id);
        setCandidateRoundScores(candidateScores);
        setCandidateInterviewMeetings(meetings);
      } catch (error) {
        console.error("Failed to fetch candidate results/analytics:", error);
      } finally {
        setIsLoadingRoundScores(false);
        setIsLoadingInterviewAnalytics(false);
      }
    };

    void fetchResultsAndAnalytics();
  }, [activeResume, activeModalTab, jobs]);

  const handleDeleteRoundScore = async (scoreId: string) => {
    if (!window.confirm("Are you sure you want to delete this round score?")) return;
    try {
      await deleteRoundScore(scoreId);
      setCandidateRoundScores(prev => prev.filter(s => s.id !== scoreId));
      toast.success("Round score deleted.");
    } catch (error) {
      console.error("Failed to delete round score:", error);
      toast.error("Failed to delete round score.");
    }
  };

  const handleResetAllScores = async () => {
    if (!activeResume) return;
    const job = jobs.find(j => j.title.toLowerCase() === activeResume.jobRole.toLowerCase());
    if (!job) return;

    if (!window.confirm(`Are you sure you want to reset ALL results for ${activeResume.candidateName}? This will allow them to reattempt the entire assessment.`)) return;

    try {
      await resetCandidateResults(activeResume.id, job.id);
      setCandidateRoundScores([]);
      
      // Update local resumes state if status was interview_completed
      if (activeResume.status === "interview_completed") {
        setResumes(prev => prev.map(c => 
          c.id === activeResume.id ? { ...c, status: "selected" as const } : c
        ));
        setActiveResume(prev => prev ? { ...prev, status: "selected" as const } : null);
      }
      
      toast.success("All results cleared. Candidate can now reattempt.");
    } catch (error) {
      console.error("Failed to reset scores:", error);
      toast.error("Failed to reset scores.");
    }
  };

  const isoToLocalInput = (iso: string) => {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const openMeetingEdit = (m: InterviewMeeting) => {
    setEditingMeeting(m);
    setEditStartLocal(isoToLocalInput(m.startAt));
    setEditEndLocal(isoToLocalInput(m.endAt));
    setEditTz(m.timezone);
    setMeetingEditOpen(true);
  };

  const saveMeetingEdit = async () => {
    if (!editingMeeting) return;
    setIsSavingMeetingEdit(true);
    try {
      await updateInterview(editingMeeting.id, {
        startAt: new Date(editStartLocal).toISOString(),
        endAt: new Date(editEndLocal).toISOString(),
        timezone: editTz,
      });
      toast.success("Meeting updated. Calendar and candidate notified.");
      setMeetingEditOpen(false);
      await loadMeetings();
    } catch (e: unknown) {
      const detail =
        typeof e === "object" && e !== null && "response" in e
          ? (e as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined;
      toast.error(typeof detail === "string" ? detail : "Could not update meeting.");
    } finally {
      setIsSavingMeetingEdit(false);
    }
  };

  const confirmDeleteMeeting = async (m: InterviewMeeting) => {
    if (
      !window.confirm(
        `Cancel this interview for ${m.candidateName}? The Zoom meeting and calendar event will be removed and the candidate will receive a cancellation email.`,
      )
    ) {
      return;
    }
    setDeletingMeetingId(m.id);
    try {
      await deleteInterview(m.id);
      toast.success("Meeting cancelled. Zoom, calendar updated, and candidate notified.");
      await loadMeetings();
      await onRefresh();
      if (editingMeeting?.id === m.id) {
        setMeetingEditOpen(false);
        setEditingMeeting(null);
      }
    } catch (e: unknown) {
      const detail =
        typeof e === "object" && e !== null && "response" in e
          ? (e as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined;
      toast.error(typeof detail === "string" ? detail : "Could not cancel meeting.");
    } finally {
      setDeletingMeetingId(null);
    }
  };

  const scheduleInterviewAutomation = async (candidateId: string) => {
    setIsSchedulingInterview(true);
    try {
      await scheduleInterview({
        candidateId,
        durationMinutes: Number.parseInt(defaultInterviewDuration, 10) || 30,
        timezone: companyTimezone,
        workStartHour: 9,
        workEndHour: 17,
        interviewType: "hr",
      });
      toast.success("Interview scheduled. Zoom, Google Calendar, and email updated.");
      await onRefresh();
      await loadMeetings();
      setOpenResumeModal(false);
      setActiveResume(null);
    } catch (e: unknown) {
      const detail =
        typeof e === "object" && e !== null && "response" in e
          ? (e as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined;
      toast.error(
        typeof detail === "string"
          ? detail
          : "Scheduling failed. Connect Zoom and Google Calendar in Settings (re-authorize to save tokens), and configure SMTP for email.",
      );
    } finally {
      setIsSchedulingInterview(false);
    }
  };

  /* ─────────────────────────────────── SIDEBAR ───────────────────────────── */
  const renderSidebarContent = (isMobile = false) => (
    <>
      <div className="mb-8 flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-2xl border border-[#96C2DB]/40 bg-[#96C2DB]/20 text-white shadow-sm">
            <ShieldCheck className="size-5" />
          </div>
          <div>
            <p className="text-xl font-bold tracking-tight text-white">
              CompanyName
            </p>
            <p className="text-[10px] uppercase tracking-[0.2em] text-[#96C2DB]">
              AI Recruiter
            </p>
          </div>
        </div>
        {isMobile && <div className="inline-flex size-10" />}
      </div>

      <div className="mb-3 text-[10px] font-bold uppercase tracking-[0.2em] text-[#96C2DB]/70">
        Menu
      </div>
      <div className="space-y-1.5">
        {(
          [
            { id: "dashboard", icon: LayoutDashboard, label: "Dashboard" },
            { id: "job-postings", icon: Briefcase, label: "Job Postings" },
            { id: "my-meetings", icon: Video, label: "My meetings" },
            { id: "settings", icon: Settings, label: "Settings" },
          ] as const
        ).map(({ id, icon: Icon, label }) => (
          <button
            key={id}
            onClick={() => handleMenuNavigation(id)}
            className={`flex w-full items-center gap-3 rounded-xl px-4 py-2.5 text-left text-sm font-medium transition ${activeMenu === id
              ? "bg-[#1f6f95] text-white shadow-sm"
              : "text-[#E5EDF1]/80 hover:bg-[#96C2DB]/20 hover:text-white"
              }`}
          >
            {activeMenu === id && (
              <span className="h-4 w-0.5 rounded-full bg-white/80" />
            )}
            <Icon className="size-4 shrink-0" />
            {label}
          </button>
        ))}
      </div>

      <div className="mt-auto space-y-2">
        <div className="rounded-xl border border-[#96C2DB]/30 bg-[#96C2DB]/10 p-4">
          <div className="flex items-center gap-3">
            <Avatar className="size-9 border border-[#96C2DB]/40">
              <AvatarFallback className="bg-[#96C2DB]/20 text-white">
                <UserCircle2 className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div>
              <p className="text-sm font-semibold text-white">HR</p>
              <p className="text-xs text-[#96C2DB]">HR Manager</p>
            </div>
          </div>
        </div>
        <Button
          variant="ghost"
          className="w-full justify-start rounded-xl text-[#E5EDF1]/70 hover:bg-red-500/15 hover:text-red-200"
          onClick={handleLogout}
        >
          <LogOut className="mr-2 size-4" /> Sign Out
        </Button>
      </div>
    </>
  );

  /* ─────────────────────────────── CANDIDATE MODAL ──────────────────────── */
  const renderCandidateModal = () => {
    if (!activeResume) return null;
    const mTok = scoreTokens(activeResume.suitability);
    const aTok = scoreTokens(activeResume.atsScore);
    const isRejected = activeResume.status === "rejected";
    const subtitle = formatSubtitle(activeResume.professionalSummary);
    const candidateMeta = extractCandidateMeta(activeResume.professionalSummary);
    const latestTrMeeting = candidateInterviewMeetings
      .filter((meeting) => (meeting.interviewType ?? "").toLowerCase() === "tr")
      .sort((a, b) => new Date(b.startAt).getTime() - new Date(a.startAt).getTime())[0];

    const averageRoundScore =
      candidateRoundScores.length > 0
        ? Math.round(
          candidateRoundScores.reduce((sum, score) => sum + score.percentage, 0) /
          candidateRoundScores.length,
        )
        : null;
    const trConfidenceScore = latestTrMeeting?.confidenceScore ?? null;
    const trEyeContactScore = latestTrMeeting?.eyeContactScore ?? null;
    const trInterviewScore =
      latestTrMeeting?.finalScore ??
      (trConfidenceScore !== null && trEyeContactScore !== null
        ? Math.round((trConfidenceScore + trEyeContactScore) / 2)
        : null);

    const aggregatedFinalScore =
      averageRoundScore !== null && trInterviewScore !== null
        ? Math.round(averageRoundScore * 0.7 + trInterviewScore * 0.3)
        : averageRoundScore ?? trInterviewScore;
    const aggregatedScoreToken = scoreTokens(aggregatedFinalScore ?? 0);

    type ContactRow = { Icon: React.ElementType; value: string; breakAll: boolean };
    const contactRows = [
      activeResume.email
        ? { Icon: Mail, value: activeResume.email, breakAll: true }
        : null,
      activeResume.phone
        ? { Icon: Phone, value: activeResume.phone, breakAll: false }
        : null,
      activeResume.location
        ? { Icon: MapPin, value: activeResume.location, breakAll: false }
        : null,
      activeResume.experience
        ? { Icon: Award, value: activeResume.experience, breakAll: false }
        : null,
    ].filter(Boolean) as ContactRow[];

    return (
      <div className="flex h-full w-full flex-col overflow-x-hidden overflow-y-auto bg-white lg:flex-row lg:items-stretch lg:overflow-hidden">
        {/* ── LEFT PANEL — 30 % colour (#E5EDF1) ── */}
        <div className="relative flex w-full flex-col overflow-x-hidden overflow-visible bg-[#E5EDF1] lg:h-full lg:w-[320px] lg:min-w-[320px] lg:shrink-0 lg:overflow-y-auto">
          <div className="pointer-events-none absolute -top-16 -right-16 h-56 w-56 rounded-full bg-[#96C2DB]/20 blur-3xl" />

          {/* Candidate Profile Header */}
          <div className="px-5 pt-5 pb-2">
            <span className="text-[10px] font-bold uppercase tracking-widest text-[#2a6080]/60">
              Candidate Profile
            </span>
          </div>

          {/* Avatar */}
          <div className="flex flex-col items-center px-6 pb-5 pt-3">
            <div className="relative mb-3">
              {activeResume.profilePhotoUrl ? (
                <img
                  src={activeResume.profilePhotoUrl}
                  alt={activeResume.candidateName}
                  className={`size-[110px] rounded-2xl border-4 object-cover shadow-lg ${isRejected
                    ? "border-[#96C2DB]/20 opacity-50 grayscale"
                    : "border-white shadow-[#96C2DB]/20"
                    }`}
                />
              ) : (
                <div
                  className={`flex size-[110px] items-center justify-center rounded-2xl border-4 bg-gradient-to-br from-[#96C2DB] to-[#5a9bbf] shadow-lg ${isRejected ? "border-[#96C2DB]/20 opacity-50" : "border-white"
                    }`}
                >
                  <span className="text-4xl font-black text-white">
                    {activeResume.candidateName.charAt(0)}
                  </span>
                </div>
              )}
              <span
                className={`absolute -bottom-1 -right-1 flex size-6 items-center justify-center rounded-full border-2 border-[#E5EDF1] text-[9px] font-bold text-white shadow-sm ${isRejected
                  ? "bg-red-500"
                  : activeResume.status === "selected"
                    ? "bg-amber-500"
                    : activeResume.status === "interview_completed"
                      ? "bg-emerald-500"
                      : "bg-[#96C2DB]"
                  }`}
              >
                {isRejected
                  ? "✕"
                  : activeResume.status === "selected"
                    ? "📅"
                    : activeResume.status === "interview_completed"
                      ? "✓"
                      : "•"}
              </span>
            </div>

            <h2
              className={`text-center text-lg font-black tracking-tight ${isRejected ? "text-[#2a6080]/40" : "text-[#1a3a4a]"
                }`}
            >
              {activeResume.candidateName}
            </h2>
            {candidateMeta && (
              <p
                className={`mt-1 text-center text-xs font-medium ${isRejected ? "text-[#2a6080]/45" : "text-[#2a6080]/70"
                  }`}
              >
                {candidateMeta}
              </p>
            )}
            <div
              className={`mt-1.5 rounded-full px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider ${isRejected
                ? "bg-[#96C2DB]/20 text-[#2a6080]/40"
                : "bg-[#96C2DB] text-white"
                }`}
            >
              {activeResume.jobRole}
            </div>
          </div>

          {/* Score bars */}
          <div className="mx-4 mb-4 overflow-hidden rounded-2xl border border-[#96C2DB]/30 bg-white shadow-sm">
            <div className="divide-y divide-[#E5EDF1]">
              {[
                { label: "Match", value: activeResume.suitability, tok: mTok, Icon: TrendingUp },
                { label: "ATS Score", value: activeResume.atsScore, tok: aTok, Icon: Zap },
              ].map(({ label, value, tok, Icon }) => (
                <div key={label} className="px-4 py-3">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-[#2a6080]/70">
                      <Icon className="size-3" />
                      {label}
                    </span>
                    <span className={`text-sm font-black ${tok.text}`}>
                      {value}%
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#E5EDF1] shadow-inner">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${value}%` }}
                      transition={{ duration: 0.8, ease: "easeOut" }}
                      className={`h-full rounded-full shadow-lg ${tok.bar} transition-all`}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Zoom link */}
          {activeResume.zoomLink && (
            <div className="mx-4 mb-4 overflow-hidden rounded-2xl border border-amber-200 bg-amber-50 shadow-sm">
              <div className="border-b border-amber-100 px-4 py-2">
                <p className="text-[10px] font-bold uppercase tracking-widest text-amber-600">
                  Interview Link
                </p>
              </div>
              <div className="p-4">
                <a
                  href={activeResume.zoomLink}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1.5 break-all text-xs font-medium text-amber-700 hover:text-amber-900"
                >
                  <Video className="size-3.5 shrink-0" />
                  {activeResume.zoomLink}
                </a>
              </div>
            </div>
          )}

          {/* Social */}
          <div className="mx-4 mb-4">
            <p className="mb-2.5 text-[10px] font-bold uppercase tracking-widest text-[#2a6080]/60">
              Connect
            </p>
            <div className="flex gap-2">
              {[
                { Icon: Linkedin, label: "LinkedIn", href: activeResume.linkedinUrl },
                { Icon: Github, label: "GitHub", href: activeResume.githubUrl },
                { Icon: Globe, label: "Website", href: activeResume.portfolioUrl },
              ].map(({ Icon, label, href }) => (
                <a
                  key={label}
                  aria-label={label}
                  href={href ?? undefined}
                  target="_blank"
                  rel="noreferrer"
                  className={`flex size-9 items-center justify-center rounded-xl border transition ${href
                    ? "border-[#96C2DB]/40 bg-white text-[#2a6080] hover:border-[#96C2DB] hover:bg-[#96C2DB] hover:text-white"
                    : "cursor-not-allowed border-[#96C2DB]/20 bg-[#E5EDF1]/30 text-[#2a6080]/30"
                    }`}
                  onClick={(e) => {
                    if (!href) e.preventDefault();
                  }}
                >
                  <Icon className="size-4" />
                </a>
              ))}
            </div>
          </div>
        </div>

        {/* ── RIGHT PANEL — 60 % white ── */}
        <div className="flex min-w-0 w-full flex-1 flex-col overflow-visible bg-white lg:min-w-[520px] lg:overflow-hidden">
          {/* Tab bar */}
          <div className="flex shrink-0 items-center gap-1 border-b border-[#E5EDF1] bg-white px-6 py-3">
            {(
              [
                { key: "overview", label: "Overview", Icon: Star },
                { key: "skills", label: "Skills", Icon: Code2 },
                { key: "projects", label: "Projects", Icon: Award },
                { key: "results", label: "Results", Icon: ListChecks },
              ] as const
            ).map(({ key, label, Icon }) => (
              <button
                key={key}
                onClick={() => setActiveModalTab(key)}
                className={`flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold transition ${activeModalTab === key
                  ? "bg-[#96C2DB] text-white shadow-sm"
                  : "text-[#2a6080]/60 hover:bg-[#E5EDF1] hover:text-[#1a3a4a]"
                  }`}
              >
                <Icon className="size-3.5" />
                {label}
              </button>
            ))}
          </div>

          {/* Tab content */}
          <div className="flex-1 overflow-visible px-6 py-6 lg:overflow-y-auto [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-[#96C2DB]/30 hover:[&::-webkit-scrollbar-thumb]:bg-[#96C2DB]/60">
            <AnimatePresence mode="wait">
              {/* ─ OVERVIEW ─ */}
              {activeModalTab === "overview" && (
                <motion.div
                  key="overview"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18 }}
                  className="space-y-5"
                >
                  {/* Score cards */}
                  <div className="grid grid-cols-3 gap-3">
                    {[
                      {
                        label: "Match Score",
                        value: `${activeResume.suitability}%`,
                        tok: mTok,
                        Icon: TrendingUp,
                      },
                      {
                        label: "ATS Score",
                        value: `${activeResume.atsScore}%`,
                        tok: aTok,
                        Icon: Zap,
                      },
                      {
                        label: "Status",
                        value: getStatusLabel(activeResume.status),
                        tok: {
                          bg: "bg-[#E5EDF1]",
                          border: "border-[#96C2DB]/40",
                          text: "text-[#2a6080]",
                          label: "text-[#2a6080]/60",
                          bar: "",
                        },
                        Icon: CheckCircle2,
                      },
                    ].map(({ label, value, tok, Icon }) => (
                      <div
                        key={label}
                        className={`flex min-h-[90px] flex-col justify-between rounded-2xl border p-4 ${tok.bg} ${tok.border}`}
                      >
                        <div
                          className={`flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest ${tok.label}`}
                        >
                          <Icon className="size-3 shrink-0" />
                          <span className="truncate">{label}</span>
                        </div>
                        <div
                          className={`mt-2 text-[22px] font-black leading-none tracking-tight ${tok.text}`}
                        >
                          {value}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* AI analysis */}
                  <div className="rounded-2xl border border-[#96C2DB]/40 bg-[#E5EDF1] p-5">
                    <div className="mb-3 flex items-center gap-2">
                      <div className="flex size-7 items-center justify-center rounded-lg bg-[#96C2DB] text-white">
                        <ShieldCheck className="size-4" />
                      </div>
                      <h4 className="font-bold text-[#1a3a4a]">
                        AI Suitability Analysis
                      </h4>
                    </div>
                    <p className="text-sm leading-relaxed text-[#2a6080]">
                      This candidate demonstrates a{" "}
                      <span className={`font-bold ${mTok.text}`}>
                        {activeResume.suitability}% match
                      </span>{" "}
                      with the role requirements. Strong technical foundation
                      with relevant project-level execution experience across
                      multiple domains.
                    </p>
                  </div>

                  {/* Education + Languages */}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <SectionCard title="Education">
                      {activeResume.education?.length ? (
                        <ul className="space-y-1.5">
                          {activeResume.education.map((item) => (
                            <li key={item} className="flex items-start gap-2">
                              <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#96C2DB]" />
                              <span className="text-sm text-[#1a3a4a]">
                                {item}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-sm text-[#2a6080]/40">
                          Not provided
                        </p>
                      )}
                    </SectionCard>

                    <SectionCard title="Languages">
                      {activeResume.languages?.length ? (
                        <div className="flex flex-wrap gap-2">
                          {activeResume.languages.map((l) => (
                            <span
                              key={l}
                              className="rounded-lg border border-[#96C2DB]/40 bg-[#E5EDF1] px-2.5 py-1 text-xs font-semibold text-[#2a6080]"
                            >
                              {l}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm text-[#2a6080]/40">
                          Not provided
                        </p>
                      )}
                    </SectionCard>
                  </div>

                  {/* Achievements */}
                  {activeResume.achievements?.length > 0 && (
                    <SectionCard title="Key Achievements">
                      <ul className="space-y-2.5">
                        {activeResume.achievements.map((a) => (
                          <li key={a} className="flex items-start gap-3">
                            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#96C2DB]" />
                            <span className="text-sm leading-snug text-[#1a3a4a]">
                              {a}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </SectionCard>
                  )}

                  {/* Certifications */}
                  {activeResume.certifications?.length > 0 && (
                    <div className="rounded-2xl border border-[#96C2DB]/30 bg-white p-5 shadow-sm">
                      <h4 className="mb-3 text-[10px] font-bold uppercase tracking-widest text-[#2a6080]/60">
                        Certifications
                      </h4>
                      <ul className="space-y-2">
                        {activeResume.certifications.map((cert) => (
                          <li
                            key={cert}
                            className="flex items-center gap-3 rounded-xl border border-[#96C2DB]/30 bg-[#E5EDF1] px-3 py-2.5"
                          >
                            <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-[#96C2DB] text-[10px] font-bold text-white">
                              ✓
                            </span>
                            <span className="text-sm text-[#1a3a4a]">
                              {cert}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Contact Information */}
                  <div className="rounded-2xl border border-[#96C2DB]/30 bg-white p-5 shadow-sm">
                    <h4 className="mb-3 text-[10px] font-bold uppercase tracking-widest text-[#2a6080]/60">
                      Contact Information
                    </h4>
                    <div className="space-y-3">
                      {contactRows.map(({ Icon, value, breakAll }, i) => (
                        <div key={i} className="flex items-start gap-3">
                          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#E5EDF1]">
                            <Icon className="size-3.5 text-[#96C2DB]" />
                          </div>
                          <span
                            className={`text-sm text-[#1a3a4a] ${breakAll ? "break-all" : ""}`}
                          >
                            {value}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Professional Summary */}
                  {subtitle && (
                    <div className="rounded-2xl border border-[#96C2DB]/30 bg-white p-5 shadow-sm">
                      <h4 className="mb-3 text-[10px] font-bold uppercase tracking-widest text-[#2a6080]/60">
                        Professional Summary
                      </h4>
                      <p className="text-sm leading-relaxed text-[#2a6080]">
                        {subtitle}
                      </p>
                    </div>
                  )}
                </motion.div>
              )}

              {/* ─ SKILLS ─ */}
              {activeModalTab === "skills" && (
                <motion.div
                  key="skills"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18 }}
                  className="min-h-[400px]"
                >
                  <SectionCard title="Technical Skills">
                    {activeResume.extractedSkills?.length ? (
                      <div className="flex flex-wrap gap-2">
                        {activeResume.extractedSkills.map((skill, i) => (
                          <motion.span
                            key={skill}
                            initial={{ opacity: 0, scale: 0.85 }}
                            animate={{ opacity: 1, scale: 1 }}
                            transition={{ delay: i * 0.035 }}
                            className="cursor-default rounded-xl border border-[#96C2DB]/50 bg-[#E5EDF1] px-3 py-1.5 text-sm font-semibold text-[#2a6080] shadow-sm transition hover:bg-[#96C2DB] hover:text-white"
                          >
                            {skill}
                          </motion.span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm text-[#2a6080]/40">
                        No skills listed.
                      </p>
                    )}
                  </SectionCard>
                </motion.div>
              )}

              {/* ─ PROJECTS ─ */}
              {activeModalTab === "projects" && (
                <motion.div
                  key="projects"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18 }}
                  className="min-h-[400px] space-y-4"
                >
                  {activeResume.projects?.length ? (
                    activeResume.projects.map((project, i) => {
                      const normalizedName =
                        typeof project.name === "string" && project.name.trim()
                          ? project.name
                          : `Project ${i + 1}`;
                      const normalizedImpact =
                        typeof project.impact === "string" && project.impact.trim()
                          ? project.impact
                          : "Project details extracted from resume.";
                      const normalizedLink =
                        typeof project.link === "string" && project.link.trim()
                          ? project.link
                          : null;
                      const normalizedTechStack = Array.isArray(project.techStack)
                        ? project.techStack.filter(
                          (tech): tech is string => typeof tech === "string" && tech.trim().length > 0,
                        )
                        : [];

                      return (
                        <motion.div
                          key={`${normalizedName}-${i}`}
                          initial={{ opacity: 0, y: 12 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: i * 0.06 }}
                          className="overflow-hidden rounded-2xl border border-[#E5EDF1] bg-white shadow-sm transition hover:border-[#96C2DB]/60 hover:shadow-md"
                        >
                          <div className="flex items-center justify-between border-b border-[#E5EDF1] bg-[#E5EDF1]/50 px-5 py-3">
                            <p className="font-bold text-[#1a3a4a]">
                              {normalizedName}
                            </p>
                            {normalizedLink && (
                              <a
                                href={normalizedLink}
                                target="_blank"
                                rel="noreferrer"
                                className="flex items-center gap-1 rounded-lg border border-[#96C2DB]/40 bg-white px-2.5 py-1 text-xs font-semibold text-[#2a6080] transition hover:bg-[#96C2DB] hover:text-white"
                              >
                                <ExternalLink className="size-3" />
                                View
                              </a>
                            )}
                          </div>
                          <div className="px-5 py-4">
                            <p className="mb-4 text-sm leading-relaxed text-[#2a6080]">
                              {normalizedImpact}
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {normalizedTechStack.map((tech) => (
                                <span
                                  key={tech}
                                  className="rounded-lg border border-[#96C2DB]/30 bg-[#E5EDF1] px-2 py-0.5 text-xs font-semibold text-[#2a6080]"
                                >
                                  {tech}
                                </span>
                              ))}
                            </div>
                          </div>
                        </motion.div>
                      );
                    })
                  ) : (
                    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#96C2DB]/40 bg-[#E5EDF1]/30 p-12 text-center">
                      <Code2 className="mb-3 size-10 text-[#96C2DB]/40" />
                      <p className="font-semibold text-[#2a6080]/60">
                        No projects listed
                      </p>
                      <p className="mt-1 text-sm text-[#2a6080]/40">
                        This candidate hasn&apos;t added any projects yet.
                      </p>
                    </div>
                  )}
                </motion.div>
              )}

              {/* ─ RESULTS ─ */}
              {activeModalTab === "results" && (
                <motion.div
                  key="results"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18 }}
                  className="min-h-[300px] space-y-4"
                >
                  {isLoadingRoundScores || isLoadingInterviewAnalytics ? (
                    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#96C2DB]/40 bg-[#E5EDF1]/30 p-12 text-center">
                      <RefreshCw className="mb-3 size-10 animate-spin text-[#96C2DB]/40" />
                      <p className="font-semibold text-[#2a6080]/60">
                        Loading final evaluation data...
                      </p>
                    </div>
                  ) : candidateRoundScores.length > 0 ? (
                    <div className="space-y-4">
                      <div className="rounded-2xl border border-[#96C2DB]/35 bg-white p-5 shadow-sm">
                        <h3 className="mb-4 text-lg font-bold text-[#1a3a4a]">Final Result Aggregation</h3>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div className="rounded-xl border border-[#96C2DB]/30 bg-[#E5EDF1]/30 p-3">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-[#2a6080]/60">Round Average</p>
                            <p className="mt-1 text-2xl font-black text-[#1a3a4a]">
                              {averageRoundScore !== null ? `${averageRoundScore}%` : "N/A"}
                            </p>
                          </div>
                          <div className="rounded-xl border border-[#96C2DB]/30 bg-[#E5EDF1]/30 p-3">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-[#2a6080]/60">TR Interview Score</p>
                            <p className="mt-1 text-2xl font-black text-[#1a3a4a]">
                              {trInterviewScore !== null ? `${Math.round(trInterviewScore)}%` : "N/A"}
                            </p>
                          </div>
                          <div className="rounded-xl border border-[#96C2DB]/30 bg-[#E5EDF1]/30 p-3">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-[#2a6080]/60">Final Hiring Score</p>
                            <p className={`mt-1 text-2xl font-black ${aggregatedFinalScore !== null ? aggregatedScoreToken.text : "text-[#1a3a4a]"}`}>
                              {aggregatedFinalScore !== null ? `${aggregatedFinalScore}%` : "N/A"}
                            </p>
                          </div>
                        </div>

                        <div className="mt-4 rounded-xl border border-[#96C2DB]/25 bg-[#E5EDF1]/25 p-3">
                          <p className="text-xs text-[#2a6080]">
                            Final score uses weighted aggregation: 70% round average + 30% TR interview analytics.
                          </p>
                          {latestTrMeeting ? (
                            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#2a6080]/80">
                              <Badge className="border border-[#96C2DB]/35 bg-white text-[#1a3a4a]">
                                Confidence: {trConfidenceScore !== null ? `${Math.round(trConfidenceScore)}%` : "N/A"}
                              </Badge>
                              <Badge className="border border-[#96C2DB]/35 bg-white text-[#1a3a4a]">
                                Eye Contact: {trEyeContactScore !== null ? `${Math.round(trEyeContactScore)}%` : "N/A"}
                              </Badge>
                              <Badge className="border border-[#96C2DB]/35 bg-white text-[#1a3a4a]">
                                Status: {(latestTrMeeting.meetingStatus ?? "scheduled").toUpperCase()}
                              </Badge>
                              <Badge className="border border-red-200 bg-red-50 text-red-700">
                                Fullscreen Warnings: {latestTrMeeting.fullscreenWarnings ?? 0}
                              </Badge>
                            </div>
                          ) : (
                            <p className="mt-2 text-xs text-[#2a6080]/70">TR interview analytics not available yet.</p>
                          )}
                        </div>
                      </div>

                      <div className="rounded-2xl border border-[#E5EDF1] bg-white p-6 shadow-sm">
                        <h3 className="mb-4 text-lg font-bold text-[#1a3a4a]">Interview Round Scores</h3>
                        <div className="space-y-3">
                          {candidateRoundScores
                            .sort((a, b) => a.roundIndex - b.roundIndex)
                            .map((round) => {
                              const tok = scoreTokens(round.percentage);
                              return (
                                <div key={round.id} className="rounded-xl border border-[#96C2DB]/30 bg-[#E5EDF1]/30 p-4">
                                  <div className="flex items-center justify-between mb-2">
                                    <div className="flex items-center gap-2">
                                      <span className="font-semibold text-[#1a3a4a]">{round.roundName}</span>
                                      <button 
                                        onClick={() => handleDeleteRoundScore(round.id)}
                                        className="text-red-400 hover:text-red-600 transition-colors p-1"
                                        title="Delete this result"
                                      >
                                        <Trash2 className="size-3.5" />
                                      </button>
                                    </div>
                                    <span className={`text-sm font-bold ${tok.text}`}>
                                      {round.correctAnswers}/{round.totalQuestions} ({round.percentage}%)
                                    </span>
                                  </div>
                                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#E5EDF1]">
                                    <div
                                      className={`h-full rounded-full ${tok.bar}`}
                                      style={{ width: `${round.percentage}%` }}
                                    />
                                  </div>
                                  <p className="mt-2 text-xs text-[#2a6080]/60">
                                    Completed: {new Date(round.completedAt).toLocaleString()}
                                  </p>
                                </div>
                              );
                            })}
                        </div>
                        <div className="mt-6 flex flex-col gap-3">
                          <button 
                            className="w-full px-5 py-3 rounded-xl font-bold transition-all duration-200 shadow-sm border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 hover:shadow-md active:scale-[0.98] flex items-center justify-center"
                            onClick={handleResetAllScores}
                          >
                            <RefreshCw className="mr-2 size-4" />
                            Reset Results & Give Reattempt
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : activeResume.results ? (
                    <div className="rounded-2xl border border-[#E5EDF1] bg-white p-6 shadow-sm">
                      <h3 className="mb-2 text-lg font-bold text-[#1a3a4a]">Interview Results</h3>
                      <div className="mb-2 text-sm text-[#2a6080]">
                        <strong>Completed At:</strong> {new Date(activeResume.results.completedAt).toLocaleString()}
                      </div>
                      <div className="mb-2 text-sm text-[#2a6080]">
                        <strong>Total Score:</strong> {activeResume.results.totalCorrect} / {activeResume.results.totalQuestions} ({activeResume.results.percentage}%)
                      </div>
                      <div className="mb-2 text-sm text-[#2a6080]">
                        <strong>Round Scores:</strong>
                        <ul className="ml-4 list-disc">
                          {Array.isArray(activeResume.results.roundScores) && activeResume.results.roundScores.map((round: { roundName: string; correct: number; total: number }, idx: number) => (
                            <li key={idx}>
                              <span className="font-medium">{round.roundName}:</span> {round.correct} / {round.total}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#96C2DB]/40 bg-[#E5EDF1]/30 p-12 text-center">
                      <ListChecks className="mb-3 size-10 text-[#96C2DB]/40" />
                      <p className="font-semibold text-[#2a6080]/60">
                        No results available
                      </p>
                      <p className="mt-1 text-sm text-[#2a6080]/40">
                        This candidate has not completed the interview yet.
                      </p>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* ── STICKY ACTIONS BAR ── */}
          <div className="sticky bottom-0 left-0 right-0 border-t border-[#E5EDF1] bg-white px-6 py-4 shadow-lg">
            <div className="mb-2">
              <p className="text-[10px] font-bold uppercase tracking-widest text-[#2a6080]/60">
                Actions
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {activeResume.atsScore >= ATS_THRESHOLD &&
                (activeResume.resumeFileUrl ? (
                  <a
                    href={activeResume.resumeFileUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <CandidateActionBtn
                      icon={FileDown}
                      label="Resume"
                      variant="secondary"
                    />
                  </a>
                ) : (
                  <CandidateActionBtn
                    icon={FileDown}
                    label="Resume"
                    variant="disabled"
                    disabled
                  />
                ))}
              {activeResume.atsScore >= ATS_THRESHOLD &&
                activeResume.status !== "rejected" && (
                  <>
                    {activeResume.authorizationStatus === "pending" && (
                      <CandidateActionBtn
                        icon={ShieldCheck}
                        label="Authorize for Test"
                        variant="accent"
                        onClick={() => openSettingsModal(activeResume.id)}
                      />
                    )}
                    {activeResume.authorizationStatus !== "pending" && (
                      <CandidateActionBtn
                        icon={Calendar}
                        label={isSchedulingInterview ? "Scheduling…" : "Schedule Interview"}
                        variant="accent"
                        disabled={isSchedulingInterview}
                        onClick={() => void scheduleInterviewAutomation(activeResume.id)}
                      />
                    )}
                  </>
                )}
              {activeResume.atsScore < ATS_THRESHOLD && (
                <CandidateActionBtn
                  icon={AlertCircle}
                  label="Reject"
                  variant="danger"
                  disabled={activeResume.status === "rejected"}
                  onClick={() => rejectCandidate(activeResume.id)}
                />
              )}
              {activeResume.status === "rejected" && (
                <CandidateActionBtn
                  icon={RefreshCw}
                  label="Move to Applied"
                  variant="secondary"
                  onClick={() => moveCandidateToApplied(activeResume.id)}
                />
              )}
              <CandidateActionBtn
                icon={Trash2}
                label="Delete"
                variant="ghost"
                onClick={() => void deleteApplication(activeResume.id)}
              />
            </div>
          </div>
        </div>
      </div>
    );
  };

  /* ─────────────────────────────── MAIN RENDER ───────────────────────────── */
  return (
    <motion.div
      key="hr-dashboard"
      className="relative min-h-screen overflow-hidden bg-slate-50"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      transition={{ duration: 0.35 }}
    >
      {/* gradient background layer */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_8%_8%,rgba(150,194,219,0.12),transparent_26%),radial-gradient(circle_at_92%_12%,rgba(229,237,241,0.18),transparent_28%)]" />

      <div className="relative min-h-screen">
        {/* Desktop sidebar */}
        <aside className="fixed inset-y-0 left-0 z-30 hidden h-screen w-64 overflow-y-auto border-r border-[#96C2DB]/20 bg-black p-5 lg:flex lg:flex-col">
          {renderSidebarContent()}
        </aside>

        {/* Main content */}
        <main
          className={`overflow-x-hidden lg:ml-64 ${activeMenu === "settings"
            ? "pt-0 pb-3 px-3 sm:px-6 sm:pb-6 lg:px-8 lg:pb-8 xl:px-10 xl:pb-10"
            : "p-3 sm:p-6 lg:p-8 xl:p-10"
            }`}
        >
          {/* Mobile topbar */}
          <div className="mb-4 flex items-center justify-between lg:hidden">
            <div className="flex items-center gap-2">
              <div className="flex size-9 items-center justify-center rounded-xl border border-[#96C2DB]/40 bg-[#E5EDF1] text-[#2a6080]">
                <ShieldCheck className="size-4" />
              </div>
              <div>
                <p className="text-sm font-bold text-[#1a3a4a]">CompanyName</p>
                <p className="text-[10px] uppercase tracking-[0.2em] text-[#2a6080]/60">
                  Recruiter
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Toggle menu"
              aria-expanded={isMobileMenuOpen}
              onClick={() => setIsMobileMenuOpen((p) => !p)}
              className="inline-flex size-10 items-center justify-center rounded-xl border border-[#96C2DB]/40 bg-[#E5EDF1]"
            >
              <span className="relative block h-4 w-5">
                <motion.span
                  className="absolute left-0 top-0 h-0.5 w-5 rounded-full bg-[#2a6080]"
                  animate={
                    isMobileMenuOpen
                      ? { y: 7, rotate: 45 }
                      : { y: 0, rotate: 0 }
                  }
                  transition={{ duration: 0.22 }}
                />
                <motion.span
                  className="absolute left-0 top-[7px] h-0.5 w-5 rounded-full bg-[#2a6080]"
                  animate={
                    isMobileMenuOpen ? { opacity: 0 } : { opacity: 1 }
                  }
                  transition={{ duration: 0.15 }}
                />
                <motion.span
                  className="absolute left-0 top-[14px] h-0.5 w-5 rounded-full bg-[#2a6080]"
                  animate={
                    isMobileMenuOpen
                      ? { y: -7, rotate: -45 }
                      : { y: 0, rotate: 0 }
                  }
                  transition={{ duration: 0.22 }}
                />
              </span>
            </button>
          </div>

          {/* Mobile menu dropdown (under navbar) */}
          <AnimatePresence>
            {isMobileMenuOpen && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
                className="mb-4 rounded-2xl border border-[#96C2DB]/20 bg-gradient-to-b from-[#1a3a4a] to-[#2a5a70] p-5 lg:hidden"
              >
                {renderSidebarContent(true)}
              </motion.div>
            )}
          </AnimatePresence>

          {/* ── DASHBOARD header ── */}
          {activeMenu === "dashboard" && (
            <div className="mb-5 space-y-3 sm:mb-6">
              <div className="rounded-2xl border border-[#96C2DB]/30 bg-white px-4 py-4 shadow-sm sm:px-5 sm:py-5">
                <div className="flex flex-col gap-4">
                  <div>
                    <h1 className="text-[2rem] font-black tracking-tight text-[#1a3a4a] sm:text-3xl">
                      Resume Pipeline
                    </h1>
                    <p className="mt-1 text-sm leading-snug text-[#2a6080]/70 sm:mt-0.5">
                      View and manage candidate applications
                    </p>
                  </div>
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute left-3 top-1/2 z-10 size-4 -translate-y-1/2 text-[#96C2DB]" />
                      <Input
                        value={searchQuery}
                        onFocus={() => setIsSearchFocused(true)}
                        onBlur={() => setIsSearchFocused(false)}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search by name, email, role…"
                        className="h-11 w-full rounded-xl !border-[#96C2DB]/40 !bg-[#E5EDF1]/40 pl-10 !text-[#1a3a4a] placeholder:!text-[#2a6080]/40 focus-visible:!border-[#96C2DB] focus-visible:!ring-[#96C2DB]/20"
                      />
                      {showSearchSuggestions && (
                        <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-xl border border-[#96C2DB]/30 bg-white shadow-lg">
                          {searchSuggestions.map((s) => (
                            <button
                              key={s}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setSearchQuery(s);
                                setIsSearchFocused(false);
                              }}
                              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-[#1a3a4a] transition hover:bg-[#E5EDF1]"
                            >
                              <Search className="size-3.5 text-[#96C2DB]" />
                              {s}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div
                      aria-hidden="true"
                      className="hidden h-11 lg:block lg:w-[170px]"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => void handleRefreshRecords()}
                      disabled={isRefreshing}
                      className="h-11 w-full rounded-xl border border-[#96C2DB]/40 !bg-[#E5EDF1]/40 !text-[#1a3a4a] hover:!bg-[#E5EDF1] disabled:opacity-70 lg:w-auto"
                    >
                      <RefreshCw className={`mr-2 size-4 ${isRefreshing ? "animate-spin" : ""}`} />
                      Refresh
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          className="h-11 w-full rounded-xl border border-[#96C2DB]/40 !bg-[#E5EDF1]/40 !text-[#1a3a4a] hover:!bg-[#E5EDF1] lg:w-auto"
                        >
                          <SlidersHorizontal className="mr-2 size-4" />
                          Filters
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        className="w-56 border border-[#96C2DB]/30 bg-white"
                      >
                        <DropdownMenuLabel className="text-[#1a3a4a]">
                          Candidate Status
                        </DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        <DropdownMenuCheckboxItem
                          checked={allStatusesSelected}
                          onCheckedChange={(checked) =>
                            setAllStatusFilters(checked === true)
                          }
                          className="text-[#2a6080]"
                        >
                          All statuses
                        </DropdownMenuCheckboxItem>
                        {(
                          [
                            "pending",
                            "selected",
                            "interview_completed",
                            "rejected",
                          ] as const
                        ).map((status) => (
                          <DropdownMenuCheckboxItem
                            key={status}
                            checked={statusFilter.includes(status)}
                            onCheckedChange={(checked) =>
                              toggleStatusFilter(status, checked === true)
                            }
                            className="text-[#2a6080]"
                          >
                            {getStatusLabel(status)}
                          </DropdownMenuCheckboxItem>
                        ))}
                        <DropdownMenuSeparator />
                        <DropdownMenuLabel className="text-[#1a3a4a]">
                          Sort By
                        </DropdownMenuLabel>
                        <DropdownMenuRadioGroup
                          value={sortOption}
                          onValueChange={(value) =>
                            setSortOption(value as CandidateSort)
                          }
                        >
                          <DropdownMenuRadioItem
                            value="newest"
                            className="text-[#2a6080]"
                          >
                            Newest
                          </DropdownMenuRadioItem>
                          <DropdownMenuRadioItem
                            value="oldest"
                            className="text-[#2a6080]"
                          >
                            Oldest
                          </DropdownMenuRadioItem>
                          <DropdownMenuRadioItem
                            value="best_match"
                            className="text-[#2a6080]"
                          >
                            Best Match
                          </DropdownMenuRadioItem>
                          <DropdownMenuRadioItem
                            value="highest_ats"
                            className="text-[#2a6080]"
                          >
                            Highest ATS
                          </DropdownMenuRadioItem>
                        </DropdownMenuRadioGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Job postings header */}
          {activeMenu === "job-postings" && (
            <div className="mb-6 rounded-2xl border border-[#96C2DB]/30 bg-white px-6 py-5 shadow-sm">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h1 className="text-2xl font-black tracking-tight text-[#1a3a4a] sm:text-3xl">
                    Job Postings
                  </h1>
                  <p className="mt-1 text-sm text-[#2a6080]/70">
                    Create and manage role configurations with ATS requirements and
                    JD uploads.
                  </p>
                </div>
                <Button
                  onClick={openCreateJobModal}
                  className="h-11 rounded-xl bg-[#1a3a4a] px-6 text-white hover:bg-[#2a5a70]"
                >
                  <Plus className="mr-2 size-4" /> Create Job
                </Button>
              </div>
            </div>
          )}

          {activeMenu === "my-meetings" && (
            <div className="mb-6 rounded-2xl border border-[#96C2DB]/30 bg-white px-6 py-5 shadow-sm">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h1 className="text-2xl font-black tracking-tight text-[#1a3a4a] sm:text-3xl">
                    My meetings
                  </h1>
                  <p className="mt-1 text-sm text-[#2a6080]/70">
                    Scheduled Zoom interviews synced with Google Calendar. Edit a meeting to
                    update Zoom, your calendar, and notify the candidate.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => void loadMeetings()}
                  disabled={meetingsLoading}
                  className="h-11 rounded-xl border border-[#96C2DB]/40 !bg-[#E5EDF1]/40 !text-[#1a3a4a] hover:!bg-[#E5EDF1]"
                >
                  <RefreshCw className={`mr-2 size-4 ${meetingsLoading ? "animate-spin" : ""}`} />
                  Refresh
                </Button>
              </div>
            </div>
          )}

          {/* ── DASHBOARD content ── */}
          {activeMenu === "dashboard" && (
            <>
              {isRefreshing ? (
                <div className="space-y-4">
                  {[1, 2, 3].map((i) => (
                    <div
                      key={`dashboard-skeleton-${i}`}
                      className="overflow-hidden rounded-2xl border border-[#96C2DB]/30 bg-white shadow-sm"
                    >
                      <div className="h-14 animate-pulse border-b border-[#E5EDF1] bg-[#E5EDF1]/70" />
                      <div className="space-y-3 p-4">
                        {[1, 2, 3].map((row) => (
                          <div
                            key={`dashboard-skeleton-${i}-row-${row}`}
                            className="h-14 animate-pulse rounded-xl bg-[#E5EDF1]/50"
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : groupedResumes.length === 0 ? (
                <div className="overflow-hidden rounded-2xl border border-[#96C2DB]/30 bg-white shadow-sm">
                  <div className="border-b border-[#E5EDF1] bg-[#E5EDF1]/40 px-4 py-3 sm:px-5">
                    <p className="font-bold text-[#1a3a4a]">Showing 0 profiles</p>
                    <p className="text-xs text-[#2a6080]/60">
                      Try broadening your search criteria to view candidates.
                    </p>
                  </div>
                  <div className="p-5">
                    <EmptyState
                      title="No resumes found"
                      description="No candidates match the current search and filter combination."
                      icon="search"
                      actionLabel="Clear filters"
                      onAction={() => {
                        setSearchQuery("");
                        setStatusFilter([
                          "pending",
                          "selected",
                          "interview_completed",
                          "rejected",
                        ]);
                        setSortOption("newest");
                      }}
                    />
                  </div>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
                    {paginatedCandidates.map((resume, ci) => (
                      <CandidateGridCard
                        key={`${resume.id}-${resume.status}`}
                        candidate={resume}
                        statusLabel={getStatusLabel(resume.status)}
                        statusBadgeClass={getStatusBadgeClass(resume.status)}
                        delay={ci * 0.04}
                        onOpenDetails={() => openResume(resume)}
                        onReject={() => rejectCandidate(resume.id)}
                        onMoveToApplied={() => moveCandidateToApplied(resume.id)}
                        onDelete={() => void deleteApplication(resume.id)}
                      />
                    ))}
                  </div>

                  {totalCandidatePages > 1 && (
                    <div className="mt-3 flex items-center justify-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setCandidatesPage((prev) => Math.max(1, prev - 1))
                        }
                        disabled={candidatesPage === 1}
                        className="rounded-lg px-3 py-2 text-sm text-slate-600 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        &lt;
                      </button>
                      {Array.from(
                        { length: totalCandidatePages },
                        (_, i) => i + 1,
                      ).map((page) => (
                        <button
                          key={`candidate-page-${page}`}
                          type="button"
                          onClick={() => setCandidatesPage(page)}
                          className={
                            page === candidatesPage
                              ? "rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white"
                              : "rounded-lg px-4 py-2 text-sm text-slate-600 transition-colors hover:bg-slate-100"
                          }
                        >
                          {page}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          setCandidatesPage((prev) =>
                            Math.min(totalCandidatePages, prev + 1),
                          )
                        }
                        disabled={candidatesPage === totalCandidatePages}
                        className="rounded-lg px-3 py-2 text-sm text-slate-600 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        &gt;
                      </button>
                    </div>
                  )}
                </>
              )}

              {/* Completed interviews */}
              <Card className="mt-5 border-[#96C2DB]/30 bg-white shadow-sm">
                <CardHeader className="border-b border-[#E5EDF1] bg-[#E5EDF1]/40 pb-4">
                  <CardTitle className="flex items-center gap-2 text-[#1a3a4a]">
                    <ListChecks className="size-5 text-[#96C2DB]" />
                    Interview Completion Results
                  </CardTitle>
                  <CardDescription className="text-[#2a6080]/60">
                    After candidate completes interview, HR can review and book
                    a Zoom call.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 pt-4">
                  {completedInterviews.length === 0 ? (
                    <EmptyState
                      title="No completed interviews yet"
                      description="Completed interview outcomes will appear here once candidates finish their rounds."
                      icon="calendar"
                    />
                  ) : (
                    completedInterviews.map((c) => (
                      <div
                        key={c.id}
                        className="flex flex-col items-start justify-between gap-3 rounded-xl border border-[#96C2DB]/30 bg-[#E5EDF1]/30 p-4 transition hover:border-[#96C2DB]/60 sm:flex-row sm:items-center"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[#1a3a4a]">
                            {c.candidateName}
                          </p>
                          <p className="text-xs text-[#2a6080]/60">
                            {c.jobRole.toUpperCase()} · Suitability {c.suitability}%
                          </p>
                        </div>
                        <Button className="h-auto w-full justify-center rounded-xl bg-[#96C2DB] px-4 py-2.5 text-white hover:bg-[#7aafc9] sm:w-auto">
                          <Video className="mr-2 size-4 shrink-0" />
                          <span className="text-sm sm:hidden">Book Zoom</span>
                          <span className="hidden text-sm sm:inline">
                            Book Zoom Meeting
                          </span>
                        </Button>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </>
          )}

          {/* ── JOB POSTINGS ── */}
          {activeMenu === "job-postings" && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-[#1a3a4a]">
                  Existing Job Roles
                </p>
                <p className="text-xs text-[#2a6080]/60">{jobs.length} role(s)</p>
              </div>

              {isRefreshing ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {[1, 2, 3].map((i) => (
                    <div
                      key={`job-skeleton-${i}`}
                      className="rounded-xl border border-[#96C2DB]/30 bg-white p-4 shadow-sm"
                    >
                      <div className="mb-2 h-5 w-2/3 animate-pulse rounded bg-[#E5EDF1]/60" />
                      <div className="mb-2 h-3 w-1/2 animate-pulse rounded bg-[#E5EDF1]/55" />
                      <div className="mb-3 h-3 w-5/6 animate-pulse rounded bg-[#E5EDF1]/50" />
                      <div className="mt-4 flex items-center justify-between gap-2">
                        <div className="flex gap-2">
                          <div className="h-8 w-16 animate-pulse rounded-lg bg-[#E5EDF1]/60" />
                          <div className="h-8 w-20 animate-pulse rounded-lg bg-[#E5EDF1]/60" />
                        </div>
                        <div className="h-8 w-16 animate-pulse rounded-lg bg-[#E5EDF1]/60" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : jobs.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#96C2DB]/40 bg-white px-6 py-14 text-center shadow-sm">
                  <Briefcase className="mx-auto mb-3 size-8 text-[#96C2DB]/70" />
                  <p className="text-sm font-semibold text-[#1a3a4a]">
                    No job roles created yet.
                  </p>
                  <p className="mt-1 text-sm text-[#2a6080]/60">
                    Click "Create Job" to get started.
                  </p>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {paginatedJobs.map((job) => (
                      <div
                        key={job.id}
                        className="rounded-xl border border-[#96C2DB]/30 bg-white p-4 shadow-sm"
                      >
                        <p className="font-bold text-[#1a3a4a]">
                          {job.title.toUpperCase()}
                        </p>
                        <p className="mt-1 text-xs text-[#2a6080]/70">
                          Required ATS: {job.requiredAts}%
                        </p>
                        <p className="truncate text-xs text-[#2a6080]/50">
                          JD: {job.jdFileName}
                        </p>
                        {job.applyLink && (
                          <>
                            <p className="mt-2 text-[11px] font-medium uppercase tracking-wide text-[#2a6080]/50">
                              Apply URL
                            </p>
                            <a
                              href={job.applyLink}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-1 flex items-center gap-1.5 truncate text-xs text-slate-400 hover:text-[#2a6080]"
                              title={job.applyLink}
                            >
                              <ExternalLink className="size-3 shrink-0" />
                              <span className="truncate">{job.applyLink}</span>
                            </a>
                          </>
                        )}
                        <div className="mt-3 flex items-center justify-between gap-2">
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="ghost"
                              className="h-8 rounded-lg px-2.5 text-xs text-[#2a6080] hover:bg-[#96C2DB]/20"
                              onClick={() => startEditJob(job)}
                            >
                              <Pencil className="mr-1 size-3" /> Edit
                            </Button>
                            {job.applyLink && (
                              <Button
                                variant="ghost"
                                className="h-8 rounded-lg bg-[#E5EDF1] px-2.5 text-xs text-[#2a6080] hover:bg-[#96C2DB]/30"
                                onClick={() => {
                                  void navigator.clipboard.writeText(
                                    job.applyLink ?? "",
                                  );
                                  toast.success("Apply link copied.");
                                }}
                              >
                                <ExternalLink className="mr-1 size-3" /> Copy Link
                              </Button>
                            )}
                          </div>
                          <Button
                            variant="ghost"
                            className="ml-auto h-8 rounded-lg bg-red-50 px-2.5 text-xs text-red-600 hover:bg-red-100"
                            onClick={() => void deleteJobRole(job.id)}
                          >
                            <Trash2 className="mr-1 size-3" /> Delete
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {totalJobPages > 1 && (
                    <div className="mt-3 flex items-center justify-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setJobsPage((prev) => Math.max(1, prev - 1))}
                        disabled={jobsPage === 1}
                        className="rounded-lg px-3 py-2 text-sm text-slate-600 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        &lt;
                      </button>
                      {Array.from({ length: totalJobPages }, (_, i) => i + 1).map((page) => (
                        <button
                          key={`job-page-${page}`}
                          type="button"
                          onClick={() => setJobsPage(page)}
                          className={
                            page === jobsPage
                              ? "rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white"
                              : "rounded-lg px-4 py-2 text-sm text-slate-600 transition-colors hover:bg-slate-100"
                          }
                        >
                          {page}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          setJobsPage((prev) => Math.min(totalJobPages, prev + 1))
                        }
                        disabled={jobsPage === totalJobPages}
                        className="rounded-lg px-3 py-2 text-sm text-slate-600 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        &gt;
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {activeMenu === "my-meetings" && (
            <section className="space-y-4">
              {meetingsLoading ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {[1, 2, 3].map((i) => (
                    <div
                      key={`meet-skeleton-${i}`}
                      className="rounded-xl border border-[#96C2DB]/30 bg-white p-4 shadow-sm"
                    >
                      <div className="mb-2 h-5 w-2/3 animate-pulse rounded bg-[#E5EDF1]/60" />
                      <div className="mb-2 h-3 w-1/2 animate-pulse rounded bg-[#E5EDF1]/55" />
                      <div className="h-14 animate-pulse rounded-xl bg-[#E5EDF1]/50" />
                    </div>
                  ))}
                </div>
              ) : meetings.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#96C2DB]/40 bg-white px-6 py-14 text-center shadow-sm">
                  <Video className="mx-auto mb-3 size-8 text-[#96C2DB]/70" />
                  <p className="text-sm font-semibold text-[#1a3a4a]">No meetings yet</p>
                  <p className="mt-1 text-sm text-[#2a6080]/60">
                    Schedule an interview from a candidate card (after authorization). The
                    Meeting Schedular agent picks a free slot using your Google Calendar.
                  </p>
                </div>
              ) : (
                <div className="space-y-6">
                  {([
                    {
                      key: "hr",
                      title: "HR Interviews",
                      description: "Final HR round meetings and follow-up discussions.",
                      items: meetings.filter((m) => (m.interviewType ?? "hr").toLowerCase() !== "tr"),
                    },
                    {
                      key: "tr",
                      title: "TR Interviews",
                      description: "Technical round meetings scheduled for shortlisted candidates.",
                      items: meetings.filter((m) => (m.interviewType ?? "").toLowerCase() === "tr"),
                    },
                  ] as const).map((section) => (
                    <div key={section.key} className="space-y-3">
                      <div className="rounded-xl border border-[#96C2DB]/25 bg-white px-4 py-3 shadow-sm">
                        <p className="text-sm font-bold text-[#1a3a4a]">{section.title}</p>
                        <p className="text-xs text-[#2a6080]/65">{section.description}</p>
                      </div>

                      {section.items.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-[#96C2DB]/30 bg-white px-4 py-8 text-center text-sm text-[#2a6080]/65">
                          No {section.title.toLowerCase()} scheduled yet.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                          {section.items.map((m) => (
                            <Card
                              key={m.id}
                              className="border-[#96C2DB]/30 bg-white shadow-sm transition hover:border-[#96C2DB]/60"
                            >
                              <CardHeader className="pb-2">
                                <CardTitle className="text-base font-bold text-[#1a3a4a] line-clamp-2">
                                  {m.title}
                                </CardTitle>
                                <CardDescription className="text-xs text-[#2a6080]/70">
                                  {m.candidateName} · {m.jobRole}
                                </CardDescription>
                                <div className="mt-2 flex flex-wrap items-center gap-2">
                                  <Badge className="border border-[#96C2DB]/40 bg-[#E5EDF1] text-[#1a3a4a]">
                                    {(m.interviewType ?? "hr").toUpperCase()} Round
                                  </Badge>
                                  <Badge className="border border-slate-200 bg-white text-slate-600">
                                    {(m.meetingStatus ?? "scheduled").toUpperCase()}
                                  </Badge>
                                  {(m.fullscreenWarnings ?? 0) > 0 ? (
                                    <Badge className="border border-red-200 bg-red-50 text-red-700">
                                      {m.fullscreenWarnings} fullscreen warning(s)
                                    </Badge>
                                  ) : null}
                                </div>
                              </CardHeader>
                              <CardContent className="space-y-3 text-sm">
                                <div className="flex items-start gap-2 text-[#2a6080]">
                                  <Clock3 className="mt-0.5 size-4 shrink-0 text-[#96C2DB]" />
                                  <div>
                                    <p className="font-medium text-[#1a3a4a]">
                                      {new Date(m.startAt).toLocaleString(undefined, {
                                        dateStyle: "medium",
                                        timeStyle: "short",
                                      })}
                                    </p>
                                    <p className="text-xs text-[#2a6080]/60">{m.timezone}</p>
                                  </div>
                                </div>
                                {m.zoomJoinUrl && (
                                  <a
                                    href={m.zoomJoinUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1f6f95] hover:underline"
                                  >
                                    <ExternalLink className="size-3.5" /> Open Zoom link
                                  </a>
                                )}
                                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                                  {(m.interviewType ?? "hr").toLowerCase() === "tr" ? (
                                    <Button
                                      type="button"
                                      disabled={openingPortalMeetingId !== null}
                                      className="h-9 flex-1 rounded-lg bg-[#1a3a4a] text-white hover:bg-[#2a5a70]"
                                      onClick={() => void openPortalInterviewRoom(m)}
                                    >
                                      {openingPortalMeetingId === m.id ? (
                                        <>
                                          <Loader2 className="mr-2 size-3.5 animate-spin" /> Preparing...
                                        </>
                                      ) : (
                                        <>
                                          <Video className="mr-2 size-3.5" /> Portal Room
                                        </>
                                      )}
                                    </Button>
                                  ) : null}
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    className="h-9 flex-1 rounded-lg border border-[#96C2DB]/40 text-[#2a6080] hover:bg-[#96C2DB]/15"
                                    onClick={() => openMeetingEdit(m)}
                                  >
                                    <Pencil className="mr-2 size-3.5" /> Edit
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    disabled={deletingMeetingId === m.id}
                                    className="h-9 flex-1 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-60"
                                    onClick={() => void confirmDeleteMeeting(m)}
                                  >
                                    <Trash2 className="mr-2 size-3.5" />
                                    {deletingMeetingId === m.id ? "Cancelling…" : "Cancel meeting"}
                                  </Button>
                                </div>
                              </CardContent>
                            </Card>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* ── SETTINGS ── */}
          {activeMenu === "settings" && (
            <Card className="border-[#96C2DB]/30 bg-white shadow-sm">
              <CardHeader className="border-b border-[#E5EDF1] bg-[#E5EDF1]/40 pb-4">
                <CardTitle className="flex items-center gap-2 text-[#1a3a4a]">
                  <Settings className="size-5 text-[#96C2DB]" /> Hiring
                  Settings
                </CardTitle>
                <CardDescription className="text-[#2a6080]/60">
                  Interactive control center for automation, integrations, and
                  scheduling defaults.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 pt-5 text-sm">
                <div className="rounded-xl border border-[#96C2DB]/35 bg-white p-4">
                  <div className="mb-4 flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-[#1a3a4a]">
                        ATS & Automation Rules
                      </p>
                      <p className="text-xs text-[#2a6080]/60">
                        Control AI decision boundaries and automatic pipeline
                        actions.
                      </p>
                    </div>
                    <Badge className="bg-[#E5EDF1] text-[#1a3a4a]">
                      Threshold {atsThresholdSetting}%
                    </Badge>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-[#1a3a4a]">Global ATS Rejection Threshold</Label>
                      <span className="text-xs font-semibold text-[#2a6080]">
                        {atsThresholdSetting}%
                      </span>
                    </div>
                    <Slider
                      min={0}
                      max={100}
                      step={1}
                      value={[atsThresholdSetting]}
                      onValueChange={(value) => setAtsThresholdSetting(value[0] ?? ATS_THRESHOLD)}
                      className="py-1 [&_[data-slot=slider-track]]:bg-slate-200 [&_[data-slot=slider-range]]:bg-[#1a3a4a] [&_[data-slot=slider-thumb]]:size-5 [&_[data-slot=slider-thumb]]:border-slate-300 [&_[data-slot=slider-thumb]]:bg-white [&_[data-slot=slider-thumb]]:shadow-md [&_[data-slot=slider-thumb]]:ring-0"
                    />
                    <p className="text-xs text-[#2a6080]/60">
                      Candidates below this score are treated as low fit.
                    </p>
                  </div>

                  <div className="mt-4 space-y-3 rounded-lg border border-[#E5EDF1] bg-[#E5EDF1]/35 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-[#1a3a4a]">
                          Automatically reject candidates below threshold
                        </p>
                        <p className="text-xs text-[#2a6080]/60">
                          Applies the rejection state without manual review.
                        </p>
                      </div>
                      <label className="hr-settings-switch shrink-0 self-center" aria-label="Automatically reject candidates below threshold">
                        <input
                          type="checkbox"
                          checked={autoRejectEnabled}
                          onChange={(event) => setAutoRejectEnabled(event.target.checked)}
                        />
                        <span className="hr-settings-slider" />
                      </label>
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-[#1a3a4a]">
                          Automatically generate credentials for candidates above the ATS threshold
                        </p>
                        <p className="text-xs text-[#2a6080]/60">
                          High ATS candidates are auto-authorized and sent portal credentials.
                        </p>
                      </div>
                      <label className="hr-settings-switch shrink-0 self-center" aria-label="Automatically generate credentials for candidates above ATS threshold">
                        <input
                          type="checkbox"
                          checked={autoShortlistEnabled}
                          onChange={(event) => setAutoShortlistEnabled(event.target.checked)}
                        />
                        <span className="hr-settings-slider" />
                      </label>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-[#96C2DB]/35 bg-white p-4">
                  <div className="mb-4">
                    <p className="text-sm font-semibold text-[#1a3a4a]">
                      Integration Management
                    </p>
                    <p className="text-xs text-[#2a6080]/60">
                      Configure Zoom and outbound email services for interview workflows.
                    </p>
                  </div>

                  <div className="rounded-lg border border-[#E5EDF1] bg-white p-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-[#1a3a4a]">Zoom Integration</p>
                        <div className="mt-1 flex items-center gap-2 text-xs text-[#2a6080]/70">
                          <span
                            className={`size-2.5 rounded-full ${zoomConnected ? "bg-emerald-500" : "bg-slate-400"
                              }`}
                          />
                          {zoomConnected
                            ? `Connected as ${zoomAccountEmail}`
                            : "Disconnected"}
                        </div>
                      </div>
                      {zoomConnected ? (
                        <Button
                          type="button"
                          variant="dangerOutline"
                          onClick={disconnectZoom}
                        >
                          Disconnect Zoom
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          disabled={isZoomConnecting}
                          className="bg-[#1a3a4a] text-white hover:bg-[#2a5a70]"
                          onClick={connectZoom}
                        >
                          {isZoomConnecting ? "Connecting..." : "Connect Zoom"}
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 rounded-lg border border-[#E5EDF1] bg-white p-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-[#1a3a4a]">Google Calendar</p>
                        <div className="mt-1 flex items-center gap-2 text-xs text-[#2a6080]/70">
                          <span
                            className={`size-2.5 rounded-full ${googleCalendarConnected ? "bg-emerald-500" : "bg-slate-400"
                              }`}
                          />
                          {googleCalendarConnected
                            ? `Connected as ${googleCalendarAccountEmail}`
                            : "Disconnected"}
                        </div>
                      </div>
                      {googleCalendarConnected ? (
                        <Button
                          type="button"
                          variant="dangerOutline"
                          onClick={disconnectGoogleCalendar}
                        >
                          Disconnect Google Calendar
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          disabled={isGoogleCalendarConnecting}
                          className="bg-[#1a3a4a] text-white hover:bg-[#2a5a70]"
                          onClick={connectGoogleCalendar}
                        >
                          {isGoogleCalendarConnecting
                            ? "Connecting..."
                            : "Connect Google Calendar"}
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 rounded-lg border border-[#E5EDF1] p-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-sm font-medium text-[#1a3a4a]">Email Configuration (SMTP)</p>
                      <Button
                        type="button"
                        onClick={openSmtpModal}
                        className="bg-black text-white hover:bg-black/90"
                      >
                        <Pencil className="mr-2 size-4" />
                        Edit
                      </Button>
                    </div>

                    <Dialog open={isSmtpModalOpen} onOpenChange={setIsSmtpModalOpen}>
                      <DialogContent className="bg-white text-[#1a3a4a] sm:max-w-[640px]">
                        <DialogHeader>
                          <DialogTitle>Email Configuration (SMTP)</DialogTitle>
                          <DialogDescription>
                            Update SMTP settings used for candidate communication.
                          </DialogDescription>
                        </DialogHeader>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div className="space-y-1.5">
                            <Label htmlFor="smtp-host" className="text-[#1a3a4a]">SMTP Host</Label>
                            <Input
                              id="smtp-host"
                              value={smtpDraftHost}
                              onChange={(event) => setSmtpDraftHost(event.target.value)}
                              placeholder="smtp.gmail.com"
                              className="!border-[#96C2DB]/40 focus-visible:!ring-[#96C2DB]/30"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <Label htmlFor="smtp-port" className="text-[#1a3a4a]">SMTP Port</Label>
                            <Input
                              id="smtp-port"
                              value={smtpDraftPort}
                              onChange={(event) => setSmtpDraftPort(event.target.value)}
                              placeholder="587"
                              className="!border-[#96C2DB]/40 focus-visible:!ring-[#96C2DB]/30"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <Label htmlFor="smtp-username" className="text-[#1a3a4a]">Username</Label>
                            <Input
                              id="smtp-username"
                              value={smtpDraftUsername}
                              onChange={(event) => setSmtpDraftUsername(event.target.value)}
                              placeholder="hr@company.com"
                              className="!border-[#96C2DB]/40 focus-visible:!ring-[#96C2DB]/30"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <Label htmlFor="smtp-password" className="text-[#1a3a4a]">Password / App Key</Label>
                            <Input
                              id="smtp-password"
                              type="password"
                              value={smtpDraftPassword}
                              onChange={(event) => setSmtpDraftPassword(event.target.value)}
                              placeholder="App password"
                              className="!border-[#96C2DB]/40 focus-visible:!ring-[#96C2DB]/30"
                            />
                          </div>
                          <div className="space-y-1.5 sm:col-span-2">
                            <Label htmlFor="smtp-from" className="text-[#1a3a4a]">From Address</Label>
                            <Input
                              id="smtp-from"
                              value={smtpDraftFromAddress}
                              onChange={(event) => setSmtpDraftFromAddress(event.target.value)}
                              placeholder="noreply@company.com"
                              className="!border-[#96C2DB]/40 focus-visible:!ring-[#96C2DB]/30"
                            />
                          </div>
                        </div>

                        <DialogFooter className="mt-2">
                          <Button
                            type="button"
                            onClick={closeSmtpModal}
                            className="bg-red-600 text-white hover:bg-red-700"
                          >
                            Cancel
                          </Button>
                          <Button
                            type="button"
                            onClick={saveSmtpConfiguration}
                            className="bg-black text-white hover:bg-black/90"
                          >
                            <CheckCircle2 className="mr-2 size-4" />
                            Save Changes
                          </Button>
                        </DialogFooter>
                      </DialogContent>
                    </Dialog>
                  </div>
                </div>

                <div className="rounded-xl border border-[#96C2DB]/35 bg-white p-4">
                  <div className="mb-3">
                    <p className="text-sm font-semibold text-[#1a3a4a]">
                      Interview Preferences
                    </p>
                    <p className="text-xs text-[#2a6080]/60">
                      Set scheduling defaults used across the interview pipeline.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label className="text-[#1a3a4a]">
                        Default Interview Duration
                      </Label>
                      <select
                        value={defaultInterviewDuration}
                        onChange={(event) => setDefaultInterviewDuration(event.target.value)}
                        className="h-10 w-full rounded-md border border-[#96C2DB]/40 bg-white px-3 text-[#1a3a4a] shadow-sm transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#96C2DB]/30"
                      >
                        <option value="15">15 mins</option>
                        <option value="30">30 mins</option>
                        <option value="45">45 mins</option>
                        <option value="60">60 mins</option>
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-[#1a3a4a]">
                        Buffer Time
                      </Label>
                      <select
                        value={interviewBufferTime}
                        onChange={(event) => setInterviewBufferTime(event.target.value)}
                        className="h-10 w-full rounded-md border border-[#96C2DB]/40 bg-white px-3 text-[#1a3a4a] shadow-sm transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#96C2DB]/30"
                      >
                        <option value="0">None</option>
                        <option value="5">5 mins</option>
                        <option value="10">10 mins</option>
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="company-timezone" className="text-[#1a3a4a]">
                        Timezone
                      </Label>
                      <Input
                        id="company-timezone"
                        list="company-timezone-list"
                        value={companyTimezone}
                        onChange={(event) => setCompanyTimezone(event.target.value)}
                        placeholder="Search timezone"
                        className="border border-[#96C2DB]/40 bg-white text-[#1a3a4a] shadow-sm focus-visible:ring-2 focus-visible:ring-[#96C2DB]/30 transition-all duration-200"
                      />
                      <datalist id="company-timezone-list">
                        {timezoneOptions.map((tz) => (
                          <option key={tz} value={tz} />
                        ))}
                      </datalist>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-[#96C2DB]/30 bg-white p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-[#1a3a4a]">
                        User Credentials
                      </p>
                      <p className="text-xs text-[#2a6080]/60">
                        Manage the HR account email and password.
                      </p>
                    </div>
                    <Button
                      type="button"
                      onClick={openCredentialsModal}
                      className="bg-black text-white hover:bg-black/90"
                    >
                      <Pencil className="mr-2 size-4" />
                      Edit
                    </Button>
                  </div>

                  <Dialog
                    open={isCredentialsModalOpen}
                    onOpenChange={setIsCredentialsModalOpen}
                  >
                    <DialogContent className="bg-white text-[#1a3a4a] sm:max-w-[640px]">
                      <DialogHeader>
                        <DialogTitle>User Credentials</DialogTitle>
                        <DialogDescription>
                          Update HR account email and password.
                        </DialogDescription>
                      </DialogHeader>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5 sm:col-span-2">
                          <Label htmlFor="settings-email" className="text-[#1a3a4a]">
                            Account Email
                          </Label>
                          <Input
                            id="settings-email"
                            value={credentialDraftEmail}
                            onChange={(event) => setCredentialDraftEmail(event.target.value)}
                            placeholder="hr@company.com"
                            className="!border-[#96C2DB]/40 focus-visible:!ring-[#96C2DB]/30"
                          />
                        </div>

                        <div className="space-y-1.5 sm:col-span-2">
                          <Label htmlFor="settings-current-password" className="text-[#1a3a4a]">
                            Current Password
                          </Label>
                          <Input
                            id="settings-current-password"
                            type="password"
                            value={credentialDraftCurrentPassword}
                            onChange={(event) => setCredentialDraftCurrentPassword(event.target.value)}
                            placeholder="Enter current password"
                            className="!border-[#96C2DB]/40 focus-visible:!ring-[#96C2DB]/30"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <Label htmlFor="settings-new-password" className="text-[#1a3a4a]">
                            New Password
                          </Label>
                          <Input
                            id="settings-new-password"
                            type="password"
                            value={credentialDraftNewPassword}
                            onChange={(event) => setCredentialDraftNewPassword(event.target.value)}
                            placeholder="At least 8 characters"
                            className="!border-[#96C2DB]/40 focus-visible:!ring-[#96C2DB]/30"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <Label htmlFor="settings-confirm-password" className="text-[#1a3a4a]">
                            Confirm Password
                          </Label>
                          <Input
                            id="settings-confirm-password"
                            type="password"
                            value={credentialDraftConfirmPassword}
                            onChange={(event) => setCredentialDraftConfirmPassword(event.target.value)}
                            placeholder="Re-enter new password"
                            className="!border-[#96C2DB]/40 focus-visible:!ring-[#96C2DB]/30"
                          />
                        </div>
                      </div>

                      <DialogFooter className="mt-2">
                        <Button
                          type="button"
                          onClick={closeCredentialsModal}
                          className="bg-red-600 text-white hover:bg-red-700"
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          onClick={() => void saveCredentials()}
                          disabled={isSavingCredentials}
                          className="bg-black text-white hover:bg-black/90"
                        >
                          <CheckCircle2 className="mr-2 size-4" />
                          {isSavingCredentials ? "Saving..." : "Save Changes"}
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                </div>

                <div className="rounded-xl border border-red-200 bg-red-50/60 p-4">
                  <div className="mb-3">
                    <p className="text-sm font-semibold text-red-700">Danger Zone</p>
                    <p className="text-xs text-red-600/80">
                      Destructive actions are permanent. Proceed carefully.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-white p-3">
                      <div>
                        <p className="text-sm font-medium text-[#1a3a4a]">Reset Pipeline</p>
                        <p className="text-xs text-[#2a6080]/65">
                          Clear all candidate records from the active pipeline.
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        className="bg-white border-red-300 text-red-600 hover:bg-red-50"
                        onClick={resetPipelineData}
                      >
                        Reset Pipeline
                      </Button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-white p-3">
                      <div>
                        <p className="text-sm font-medium text-[#1a3a4a]">Delete Workspace</p>
                        <p className="text-xs text-[#2a6080]/65">
                          Delete the company workspace and sign out immediately.
                        </p>
                      </div>
                      <Button
                        type="button"
                        className="bg-red-600 text-white hover:bg-red-700"
                        onClick={deleteWorkspace}
                      >
                        Delete Workspace
                      </Button>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </main>
      </div>

      {activePortalMeeting ? (
        <PortalInterviewRoom
          meeting={activePortalMeeting}
          participantType="hr"
          talkingPoints={portalTalkingPoints}
          onClose={() => {
            void closePortalInterviewRoom();
          }}
          onFullscreenWarning={() => {
            void reportInterviewWarning(activePortalMeeting.id, { actor: "candidate", reason: "fullscreen-exit" });
            toast.warn(`Candidate fullscreen alert: ${activePortalMeeting.candidateName}`);
          }}
          onComplete={() => {
            // Keep confidence/eye-contact sourced from candidate feed only.
            void saveInterviewAnalytics(activePortalMeeting.id, {
              source: "hr",
            });
            void closePortalInterviewRoom();
          }}
        />
      ) : null}

      <Dialog
        open={meetingEditOpen}
        onOpenChange={(open) => {
          setMeetingEditOpen(open);
          if (!open) setEditingMeeting(null);
        }}
      >
        <DialogContent className="border-[#96C2DB]/30 bg-white text-[#1a3a4a] sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle>Edit meeting</DialogTitle>
            <DialogDescription className="text-[#2a6080]/70">
              Updates Zoom, Google Calendar, and email — the candidate receives the same Zoom link.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="meet-start">Start</Label>
              <Input
                id="meet-start"
                type="datetime-local"
                value={editStartLocal}
                onChange={(e) => setEditStartLocal(e.target.value)}
                className="!border-[#96C2DB]/40"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="meet-end">End</Label>
              <Input
                id="meet-end"
                type="datetime-local"
                value={editEndLocal}
                onChange={(e) => setEditEndLocal(e.target.value)}
                className="!border-[#96C2DB]/40"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="meet-tz">Timezone (IANA)</Label>
              <Input
                id="meet-tz"
                value={editTz}
                onChange={(e) => setEditTz(e.target.value)}
                placeholder="UTC or America/New_York"
                className="!border-[#96C2DB]/40"
              />
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="ghost" onClick={() => setMeetingEditOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              className="bg-[#1a3a4a] text-white hover:bg-[#2a5a70]"
              disabled={isSavingMeetingEdit}
              onClick={() => void saveMeetingEdit()}
            >
              {isSavingMeetingEdit ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Job modal ── */}
      <Dialog
        open={isJobModalOpen}
        onOpenChange={(open) => {
          setIsJobModalOpen(open);
          if (!open) resetJobModalState();
        }}
      >
        <DialogContent className="flex max-h-[92vh] w-[98vw] max-w-[98vw] flex-col overflow-hidden border-[#96C2DB]/30 bg-white p-0 text-[#1a3a4a] sm:max-w-[1420px]">
          <DialogHeader className="shrink-0 border-b border-[#96C2DB]/20 px-6 py-5">
            <DialogTitle>
              {jobModalMode === "create" ? "Create Job" : "Edit Job"}
            </DialogTitle>
            <DialogDescription className="text-[#2a6080]/60">
              Fill in role details, upload the JD, and optionally add bulk resumes.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-6 py-6 lg:flex-row">
            <div className="flex w-full flex-col space-y-6 lg:w-[55%]">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Role Details</h3>

              <div className="space-y-2">
                <Label htmlFor="job-role">Job Role *</Label>
                <Input
                  id="job-role"
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="e.g., Frontend Engineer"
                  className="!border-[#96C2DB]/40 focus-visible:!border-[#1a3a4a]"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="job-department">Department</Label>
                  <select
                    id="job-department"
                    value={jobDepartment}
                    onChange={(e) => setJobDepartment(e.target.value)}
                    className="h-10 w-full rounded-md border border-[#96C2DB]/40 bg-white px-3 text-sm text-[#1a3a4a] outline-none transition focus:border-[#1a3a4a] focus:ring-2 focus:ring-[#1a3a4a]/10"
                  >
                    <option value="Engineering">Engineering</option>
                    <option value="Design">Design</option>
                    <option value="Product">Product</option>
                  </select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="job-location">Location</Label>
                  <Input
                    id="job-location"
                    placeholder="Remote / City"
                    value={jobLocation}
                    onChange={(e) => setJobLocation(e.target.value)}
                    className="!border-[#96C2DB]/40"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label>Work Type</Label>
                <div className="flex flex-wrap gap-2">
                  {(["Full-time", "Part-time", "Contract"] as const).map((type) => (
                    <button
                      key={type}
                      type="button"
                      className={
                        jobWorkType === type
                          ? "rounded-lg border border-[#1a3a4a] bg-[#1a3a4a] px-4 py-2 font-semibold text-white transition-colors hover:bg-[#2a5a70]"
                          : "rounded-lg border border-[#96C2DB]/60 bg-white px-4 py-2 font-semibold text-[#2a6080] transition-colors hover:bg-[#E5EDF1]/40"
                      }
                      onClick={() => setJobWorkType(type)}
                    >
                      {type}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <Label>Experience (yrs)</Label>
                <div className="flex gap-2">
                  <Input
                    type="number"
                    placeholder="Min"
                    value={jobExperienceMin}
                    onChange={(e) => setJobExperienceMin(e.target.value)}
                    className="!border-[#96C2DB]/40"
                  />
                  <Input
                    type="number"
                    placeholder="Max"
                    value={jobExperienceMax}
                    onChange={(e) => setJobExperienceMax(e.target.value)}
                    className="!border-[#96C2DB]/40"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label>Salary Range (optional)</Label>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <select
                    value={jobSalaryCurrency}
                    onChange={(e) => setJobSalaryCurrency(e.target.value)}
                    className="h-10 w-full rounded-md border border-[#96C2DB]/40 bg-white px-3 text-sm text-[#1a3a4a] outline-none transition focus:border-[#1a3a4a] focus:ring-2 focus:ring-[#1a3a4a]/10"
                  >
                    <option value="USD">USD</option>
                    <option value="INR">INR</option>
                  </select>
                  <Input
                    placeholder="Min"
                    type="number"
                    value={jobSalaryMin}
                    onChange={(e) => setJobSalaryMin(e.target.value)}
                    className="!border-[#96C2DB]/40"
                  />
                  <Input
                    placeholder="Max"
                    type="number"
                    value={jobSalaryMax}
                    onChange={(e) => setJobSalaryMax(e.target.value)}
                    className="!border-[#96C2DB]/40"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label>Required ATS Match (%)</Label>
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={jobAts}
                    onChange={(e) => setJobAts(Number(e.target.value))}
                    className="job-ats-slider h-2 w-full cursor-pointer appearance-none rounded-full"
                    style={{
                      background: `linear-gradient(to right, #1a3a4a 0%, #1a3a4a ${jobAts}%, #e2e8f0 ${jobAts}%, #e2e8f0 100%)`,
                    }}
                  />
                  <span className="w-12 text-right text-sm">{jobAts}%</span>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="job-deadline">Application Deadline</Label>
                <Input
                  id="job-deadline"
                  type="date"
                  value={jobApplicationDeadline}
                  onChange={(e) => setJobApplicationDeadline(e.target.value)}
                  className="!border-[#96C2DB]/40"
                />
              </div>
            </div>

            <div className="flex w-full flex-col space-y-6 lg:w-[45%]">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Interview &amp; Documents</h3>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label>Interview Rounds ({jobInterviewRounds.length})</Label>
                  <button
                    type="button"
                    className="rounded-md px-3 py-1.5 text-sm font-semibold text-[#2a6080] transition-colors hover:bg-[#E5EDF1]/60"
                    onClick={() =>
                      setJobInterviewRounds([
                        ...jobInterviewRounds,
                        `Round ${jobInterviewRounds.length + 1}`,
                      ])
                    }
                  >
                    + Add Round
                  </button>
                </div>

                <div className="modal-scroll space-y-2 max-h-[150px] overflow-y-auto pr-2">
                  {jobInterviewRounds.map((roundName, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-2 rounded-md border border-[#96C2DB]/30 px-2 py-2"
                    >
                      <span className="text-xs text-[#2a6080]/70">{idx + 1}.</span>
                      <Input
                        value={roundName}
                        onChange={(e) => {
                          const newRounds = [...jobInterviewRounds];
                          newRounds[idx] = e.target.value;
                          setJobInterviewRounds(newRounds);
                        }}
                        className="!border-[#96C2DB]/30"
                      />
                      <button
                        type="button"
                        className="inline-flex size-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-red-50 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-40"
                        onClick={() => {
                          const newRounds = [...jobInterviewRounds];
                          newRounds.splice(idx, 1);
                          setJobInterviewRounds(newRounds);
                        }}
                        disabled={jobInterviewRounds.length <= 1}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <Label>
                  JD PDF Upload {jobModalMode === "create" ? "*" : "(optional)"}
                </Label>

                <input
                  ref={jobFileInputRef}
                  type="file"
                  accept=".pdf"
                  className="hidden"
                  onChange={(e) => handleJobFileSelect(e.target.files?.[0])}
                />

                <button
                  type="button"
                  onClick={() => jobFileInputRef.current?.click()}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setIsJobDropzoneActive(true);
                  }}
                  onDragLeave={(event) => {
                    event.preventDefault();
                    setIsJobDropzoneActive(false);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    setIsJobDropzoneActive(false);
                    handleJobFileSelect(event.dataTransfer.files?.[0]);
                  }}
                  className={`flex min-h-[280px] w-full flex-col items-center justify-center rounded-lg border-2 border-dashed bg-white ${isJobDropzoneActive ? "border-[#2a6080]" : "border-[#96C2DB]/40"}`}
                >
                  <Upload className="size-5 text-[#2a6080]" />
                  <p className="text-sm font-medium">Click or drag to upload</p>
                  <p className="text-xs text-[#2a6080]/60">PDF up to 5MB</p>
                  {jobFileName ? (
                    <>
                      <p className="mt-2 text-xs text-[#1a3a4a]/70">Selected: {jobFileName}</p>
                      {jobUploadState === "uploading" ? (
                        <p className="text-xs text-[#2a6080]/70">Uploading... {jobUploadProgress}%</p>
                      ) : null}
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          resetSelectedJobFile();
                        }}
                        className="mt-1 rounded-md px-2.5 py-1 text-xs font-medium text-[#2a6080] transition-colors hover:bg-[#E5EDF1]/60"
                      >
                        Clear file
                      </button>
                    </>
                  ) : null}
                </button>
              </div>

              <div className="space-y-2">
                <Label>Bulk Resumes (optional)</Label>

                <input
                  ref={jobBulkFileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  accept=".zip,.pdf,.txt"
                  onChange={(e) => handleBulkResumeSelect(e.target.files)}
                />

                <button
                  type="button"
                  onClick={() => jobBulkFileInputRef.current?.click()}
                  className="flex min-h-[220px] w-full flex-col items-center justify-center rounded-lg border-2 border-dashed border-[#96C2DB]/40"
                >
                  <Upload className="size-5 text-[#2a6080]" />
                  <p className="text-sm font-medium">Upload ZIP or multiple files</p>
                  <p className="text-xs text-[#2a6080]/60">PDF / TXT / ZIP</p>
                  {jobBulkFiles.length > 0 ? (
                    <>
                      <p className="mt-2 text-xs text-[#1a3a4a]/70">
                        {jobBulkFiles.length} file{jobBulkFiles.length > 1 ? "s" : ""} selected
                      </p>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          resetSelectedBulkResumeFiles();
                        }}
                        className="mt-1 rounded-md px-2.5 py-1 text-xs font-medium text-[#2a6080] transition-colors hover:bg-[#E5EDF1]/60"
                      >
                        Clear files
                      </button>
                    </>
                  ) : null}
                </button>
              </div>
            </div>
          </div>

          <DialogFooter className="flex shrink-0 justify-end gap-3 border-t border-[#96C2DB]/20 px-6 py-5">
            <button
              type="button"
              className="rounded-lg border border-[#96C2DB]/60 bg-white px-5 py-2.5 font-semibold text-[#2a6080] transition-colors hover:bg-[#E5EDF1]/40"
              onClick={() => setIsJobModalOpen(false)}
            >
              Cancel
            </button>

            <button
              type="button"
              onClick={() => void saveJob()}
              disabled={isSavingJob || jobUploadState === "uploading"}
              className="rounded-lg bg-[#1a3a4a] px-5 py-2.5 font-semibold text-white transition-colors hover:bg-[#2a5a70] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSavingJob
                ? "Saving..."
                : jobModalMode === "create"
                  ? "Create Job"
                  : "Save Changes"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Low ATS prompt ── */}
      <Dialog
        open={showRejectPrompt}
        onOpenChange={(open) => !open && setLowAtsPromptDismissed(true)}
      >
        <DialogContent className="border-[#96C2DB]/30 bg-white text-[#1a3a4a]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[#1a3a4a]">
              <AlertCircle className="size-5 text-amber-500" />
              HR Action Required: Low ATS Profiles
            </DialogTitle>
            <DialogDescription className="text-[#2a6080]/60">
              {lowAtsResumes.length} candidate profile(s) are below ATS{" "}
              {ATS_THRESHOLD}. Choose one action.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex flex-col sm:flex-row gap-3">
            <button
              className="flex-1 px-5 py-2.5 rounded-xl font-bold transition-all duration-200 shadow-sm border border-amber-200 bg-white text-amber-700 hover:bg-amber-50 hover:shadow-md active:scale-[0.98] flex items-center justify-center"
              onClick={keepLowAtsResumes}
            >
              <Pencil className="mr-2 size-4" />
              Review Manually
            </button>
            <button
              className="flex-1 px-5 py-2.5 rounded-xl font-bold transition-all duration-200 shadow-sm border border-red-200 bg-red-600 text-white hover:bg-red-700 hover:shadow-md active:scale-[0.98] flex items-center justify-center"
              onClick={rejectLowAtsResumes}
            >
              <Trash2 className="mr-2 size-4" />
              Reject All Low ATS
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Settings & Authorization Modal ── */}
      <Dialog open={isSettingsModalOpen} onOpenChange={setIsSettingsModalOpen}>
        <DialogContent className="border-[#96C2DB]/30 bg-white text-[#1a3a4a] sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[#1a3a4a]">
              <Settings className="size-5 text-[#667eea]" />
              Grant Portal Access
            </DialogTitle>
            <DialogDescription className="text-[#2a6080]/60">
              Authorize {activeResume?.candidateName} for the assessment portal.
              An email with login credentials will be sent.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="rounded-xl border border-[#96C2DB]/30 bg-[#E8EEF4]/40 p-4">
              <p className="text-sm font-medium text-[#1a3a4a]">Candidate Details</p>
              <div className="mt-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-[#2a6080]">Name:</span>
                  <span className="font-medium text-[#1a3a4a]">
                    {activeResume?.candidateName}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-[#2a6080]">Email:</span>
                  <span className="font-medium text-[#1a3a4a]">
                    {activeResume?.email}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-[#2a6080]">Position:</span>
                  <span className="font-medium text-[#1a3a4a]">
                    {activeResume?.jobRole}
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
              <p className="flex items-start gap-2 text-xs text-amber-800">
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                <span>
                  A secure password will be generated and sent via email. The candidate
                  can change it upon first login.
                </span>
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              className="border border-gray-300 bg-white text-slate-700 hover:bg-gray-50"
              onClick={() => setIsSettingsModalOpen(false)}
              disabled={isAuthorizingCandidate}
            >
              Cancel
            </Button>
            <Button
              onClick={() => void authorizeCandidate()}
              disabled={isAuthorizingCandidate}
              className="bg-[#667eea] text-white hover:bg-[#5568d3]"
            >
              {isAuthorizingCandidate ? (
                <>
                  <span className="mr-2 inline-block animate-spin">⚙️</span>
                  Sending...
                </>
              ) : (
                "Send Authorization"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Candidate detail modal ── */}
      <Dialog open={openResumeModal} onOpenChange={setOpenResumeModal}>
        <DialogContent className="h-[92vh] w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] overflow-y-auto border border-[#96C2DB]/30 bg-white p-0 text-[#1a3a4a] shadow-2xl sm:w-[900px] sm:min-w-[900px] sm:max-w-[900px] sm:overflow-hidden lg:w-[1100px] lg:min-w-[1100px] lg:max-w-[1100px] xl:w-[1200px] xl:min-w-[1200px] xl:max-w-[1200px]">
          <DialogHeader className="sr-only">
            <DialogTitle>Candidate Application Details</DialogTitle>
            <DialogDescription>
              Detailed view of candidate profile, resume information, and
              application actions.
            </DialogDescription>
          </DialogHeader>
          {activeResume ? renderCandidateModal() : null}
        </DialogContent>
      </Dialog>
    </motion.div>
  );
}

/* ─────────────────────────── SUB-COMPONENTS ──────────────────────────────── */

type ActionVariant = "accent" | "secondary" | "danger" | "ghost" | "disabled";

function CandidateActionBtn({
  icon: Icon,
  label,
  variant,
  onClick,
  disabled,
}: {
  icon: React.ElementType;
  label: string;
  variant: ActionVariant;
  onClick?: () => void;
  disabled?: boolean;
}) {
  const styles: Record<ActionVariant, string> = {
    accent:
      "border-[#96C2DB] bg-[#96C2DB] text-white hover:bg-[#7aafc9] hover:border-[#7aafc9]",
    secondary:
      "border-[#96C2DB]/40 bg-[#E5EDF1] text-[#2a6080] hover:bg-[#96C2DB] hover:text-white",
    danger:
      "border-red-300 bg-red-50 text-red-600 hover:bg-red-600 hover:text-white disabled:opacity-40",
    ghost:
      "border-[#96C2DB]/30 bg-white text-[#2a6080] hover:bg-[#E5EDF1]",
    disabled:
      "border-[#96C2DB]/20 bg-[#E5EDF1]/30 text-[#2a6080]/30 cursor-not-allowed",
  };

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${styles[variant]}`}
    >
      <Icon className="size-3.5" />
      {label}
    </button>
  );
}

function CandidateGridCard({
  candidate,
  statusLabel,
  statusBadgeClass,
  delay,
  onOpenDetails,
  onReject,
  onMoveToApplied,
  onDelete,
}: {
  candidate: ResumeCandidate;
  statusLabel: string;
  statusBadgeClass: string;
  delay: number;
  onOpenDetails: () => void;
  onReject: () => void;
  onMoveToApplied: () => void;
  onDelete: () => void;
}) {
  const [isRejected, setIsRejected] = useState(candidate.status === "rejected");
  const formattedJobRole = candidate.jobRole
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());
  const normalizedExperience = String(candidate.experience ?? "").trim();
  const parsedExperience = Number.parseFloat(
    normalizedExperience.replace(/[^\d.]/g, ""),
  );
  const isFresher =
    normalizedExperience.toLowerCase().includes("fresher") ||
    (!Number.isNaN(parsedExperience) && parsedExperience === 0);
  const experienceLabel = isFresher
    ? "Fresher"
    : Number.isNaN(parsedExperience)
      ? normalizedExperience
      : `${Number.isInteger(parsedExperience) ? parsedExperience.toFixed(0) : parsedExperience} Years Experience`;
  const companyLabel = candidate.currentCompany?.trim() || "No current company";
  const formattedCompanyLabel = candidate.currentCompany?.trim()
    ? companyLabel.toLowerCase().replace(/\b\w/g, (char) => char.toUpperCase())
    : companyLabel;

  const handleRejectDelete = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!isRejected) {
      setIsRejected(true);
      onReject();
      return;
    }
    onDelete();
  };

  return (
    <motion.article
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, delay }}
      whileHover={{ y: -2 }}
      role="button"
      tabIndex={0}
      onClick={onOpenDetails}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpenDetails();
        }
      }}
      className="group relative h-full cursor-pointer rounded-2xl border border-[#96C2DB]/30 bg-white p-4 text-left shadow-sm transition-shadow duration-300 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#96C2DB]"
    >
      <Badge
        className={`absolute right-4 top-4 whitespace-nowrap text-[11px] font-semibold sm:text-xs ${statusBadgeClass}`}
      >
        {statusLabel}
      </Badge>

      <div className="mb-2.5 flex items-center gap-3 pr-20">
        <Avatar className="size-10 rounded-xl border border-[#96C2DB]/30 bg-[#E5EDF1]">
          <AvatarImage
            src={candidate.profilePhotoUrl}
            alt={candidate.candidateName}
            className="rounded-xl object-cover"
          />
          <AvatarFallback className="rounded-xl bg-[#E5EDF1] text-xs font-bold text-[#2a6080]">
            {candidate.candidateName.charAt(0)}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-[#1a3a4a]">
            {candidate.candidateName}
          </p>
          <p className="truncate text-sm font-semibold text-slate-600">
            {formattedJobRole}
          </p>
        </div>
      </div>

      <div className="mb-3 flex flex-col gap-1 text-[11px] text-slate-500">
        <p className="flex items-center gap-2 truncate">
          <Mail className="size-3.5 text-slate-400" />
          {candidate.email}
        </p>
        <p className="flex items-center gap-2 truncate">
          <Briefcase className="size-3.5 text-slate-400" />
          {formattedCompanyLabel}
        </p>
        <p className="flex items-center gap-2 truncate">
          <Clock3 className="size-3.5 text-slate-400" />
          {isFresher ? (
            <span className="font-medium text-emerald-600">Fresher</span>
          ) : (
            experienceLabel
          )}
        </p>
      </div>

      <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
        <Badge className="border border-gray-200 bg-white text-xs font-medium text-slate-500">
          Match {candidate.suitability}%
        </Badge>
        <Badge className="border border-transparent bg-teal-50 text-xs font-medium text-teal-700">
          ATS {candidate.atsScore}%
        </Badge>
      </div>

      <div className="pointer-events-none mt-0 max-h-0 overflow-hidden opacity-0 transition-all duration-300 group-hover:mt-4 group-hover:max-h-24 group-hover:border-t group-hover:border-gray-100 group-hover:pt-4 group-hover:opacity-100 group-focus-within:mt-4 group-focus-within:max-h-24 group-focus-within:border-t group-focus-within:border-gray-100 group-focus-within:pt-4 group-focus-within:opacity-100">
        <div className="flex w-full gap-3">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpenDetails();
            }}
            className="pointer-events-auto h-10 flex-1 rounded-lg border border-gray-200 bg-white px-4 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
          >
            View Details
          </button>
          {isRejected ? (
            <>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onMoveToApplied();
                }}
                className="pointer-events-auto h-10 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                Move to Applied
              </button>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onDelete();
                }}
                className="pointer-events-auto h-10 rounded-lg bg-red-700 px-4 text-xs font-semibold text-white transition hover:bg-red-800"
              >
                Delete
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleRejectDelete}
              className="pointer-events-auto h-10 rounded-lg bg-red-500 px-6 text-xs font-semibold text-white transition hover:bg-red-600"
            >
              Reject
            </button>
          )}
        </div>
      </div>
    </motion.article>
  );
}

function SectionCard({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-[#96C2DB]/30 bg-white shadow-sm">
      <div className="border-b border-[#E5EDF1] bg-[#E5EDF1]/50 px-5 py-2.5">
        <h4 className="text-[10px] font-bold uppercase tracking-widest text-[#2a6080]/60">
          {title}
        </h4>
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}

function EmptyState({
  title,
  description,
  icon,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  icon: "search" | "calendar";
  actionLabel?: string;
  onAction?: () => void;
}) {
  const Icon = icon === "search" ? Search : Calendar;

  return (
    <div className="rounded-2xl border border-dashed border-[#96C2DB]/40 bg-[#E5EDF1]/30 p-8 text-center">
      <div className="mx-auto mb-4 flex size-16 items-center justify-center rounded-2xl bg-white/70">
        <Icon className="size-8 text-[#2a6080]/35" />
      </div>
      <p className="text-lg font-medium text-slate-500">{title}</p>
      <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-[#2a6080]/65">
        {description}
      </p>
      {actionLabel && onAction ? (
        <button
          type="button"
          onClick={onAction}
          className="mt-4 text-sm font-semibold text-[#1f6f95] underline decoration-[#1f6f95]/40 underline-offset-4 transition hover:text-[#1a3a4a]"
        >
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}