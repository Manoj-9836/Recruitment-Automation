export type Role = "hr" | "candidate" | "recruiter";
export type CandidateGender = "male" | "female" | "other" | "undisclosed";
export type PipelineStage = "Applied" | "Screen" | "Interview" | "Onsite" | "Offer" | "Hired" | "Archived";
export type AssessmentType = "aptitude" | "verbal" | "coding";
export type ProctorSignal = {
  type: "noise" | "multiple_people" | "mobile_phone" | "tab_switch" | "fullscreen_exit";
  occurredAt: string;
  message: string;
};

export type ScreeningQuestion = {
  id: string;
  prompt: string;
  options?: string[];
  title?: string;
  starter_code?: string;
  test_cases?: {input: string; output: string}[];
};

export type ScreeningSection = {
  type: AssessmentType;
  title: string;
  questions: ScreeningQuestion[];
};

export type ScreeningPlanItem = {
  type: AssessmentType;
  title: string;
  questionCount: number;
};

export type ScreeningQuestionResult = {
  questionId: string;
  correct?: boolean;
  title?: string;
  score?: number;
  feedback?: string;
};

export type ScreeningScoreSection = {
  type: AssessmentType;
  name: string;
  correct: number | null;
  total: number;
  percentage: number;
  questionResults: ScreeningQuestionResult[];
};

export type ScreeningScorecard = {
  overallPercentage: number;
  sections: ScreeningScoreSection[];
};

export type ScreeningAnalysis = {
  summary: string;
  strengths: string[];
  areas_to_improve: string[];
};

export type CandidateScreeningState = {
  exists: boolean;
  status: "generating" | "ready" | "failed" | "submitted" | null;
  generationStatus: "idle" | "generating" | "failed";
  generationError: string | null;
  evaluationError: string | null;
  plan: ScreeningPlanItem[];
  sections: ScreeningSection[];
  scorecard: ScreeningScorecard | null;
  analysis: ScreeningAnalysis | null;
  proctorSignals: ProctorSignal[];
  completedAt: string | null;
  emailSent?: boolean;
};

export type ResumeProject = {
  name: string;
  techStack: string[];
  impact: string;
  link?: string;
};

export type ReportCard = {
  candidateName: string;
  jobRole: string;
  completedAt: string; // ISO timestamp
  totalCorrect: number;
  totalQuestions: number;
  percentage: number;
  roundScores: { roundName: string; correct: number; total: number }[];
};

export type ResumeCandidate = {
  revision?: number;
  jobId?: string | null;
  id: string;
  candidateName: string;
  jobRole: string;
  atsScore: number;
  badges?: string[];
  gender?: CandidateGender | null;
  extractedSkills: string[];
  certifications: string[];
  achievements: string[];
  experience: string;
  suitability: number;
  status: "processing" | "pending" | "analysis_failed" | "selected" | "interview_completed" | "rejected";
  pipelineStage?: PipelineStage | null;
  appliedAt?: string | null;
  stageEnteredAt?: string | null;
  results?: ReportCard | null; // Stores interview results/report card
  authorizationStatus?: "pending" | "authorized" | "credentials_sent" | "portal_accessed";
  interviewRounds?: (string | { name?: string })[];
  email: string;
  phone?: string;
  location?: string;
  education?: string[];
  languages?: string[];
  professionalSummary?: string;
  projects?: ResumeProject[];
  zoomLink?: string;
  linkedinUrl?: string;
  githubUrl?: string;
  portfolioUrl?: string;
  currentCompany?: string;
  profilePhotoUrl?: string;
  resumeFileUrl?: string;
};

export type RecruiterAssignment = { name: string; email: string; type: "HR" | "TR" };
export type CodingAssessmentQuestion = {
  id: string;
  title: string;
  prompt: string;
  starter_code: string;
  test_cases: { input: string; output: string }[];
  rubric: string;
};
export type JobCodingQuestions = {
  jobId: string;
  questions: CodingAssessmentQuestion[];
  alternatives: CodingAssessmentQuestion[];
  version: string | null;
  hasCoding: boolean;
  missing: string[];
  locked: boolean;
};
export type JobPosting = {
  assignments?: RecruiterAssignment[];
  id: string;
  title: string;
  department?: string;
  location?: string;
  workType?: string;
  experienceMin?: number | null;
  experienceMax?: number | null;
  salaryCurrency?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  applicationDeadline?: string | null;
  requiredAts: number;
  jdFileName: string;
  jdFileUrl?: string;
  applySlug?: string;
  applyLink?: string;
  isActive?: boolean;
  interviewRounds?: (string | { name?: string })[];
  assessmentPlan?: AssessmentType[];
};

export type JobApplicationPayload = {
  fullName: string;
  gender?: CandidateGender;
  dateOfBirth?: string;
  email: string;
  phone?: string;
  location?: string;
  totalExperience?: string;
  currentCompany?: string;
  linkedinUrl?: string;
  portfolioUrl?: string;
  education?: string;
  professionalSummary?: string;
  resume: File;
  profilePhoto?: File | null;
};

export type PublicJobPosting = {
  id: string;
  title: string;
  location?: string | null;
  workType?: string | null;
  jdFileName: string;
  jdFileUrl?: string | null;
  applySlug: string;
};

export type InterviewMeeting = {
  id: string;
  candidateId: string;
  candidateName: string;
  jobRole: string;
  candidateEmail: string;
  title: string;
  startAt: string;
  endAt: string;
  timezone: string;
  interviewType?: "tr" | "hr" | string;
  meetingStatus?: "scheduled" | "live" | "completed" | string;
  sessionKey?: string | null;
  zoomAccess?: "upcoming" | "waiting" | "open" | "ended" | null;
  zoomJoinUrl: string | null;
  zoomMeetingId: string | null;
  googleEventId: string | null;
  fullscreenWarnings?: number;
  confidenceScore?: number | null;
  eyeContactScore?: number | null;
  finalScore?: number | null;
};
