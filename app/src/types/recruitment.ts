export type Role = "hr" | "candidate";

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
  id: string;
  candidateName: string;
  jobRole: string;
  atsScore: number;
  extractedSkills: string[];
  certifications: string[];
  achievements: string[];
  experience: string;
  suitability: number;
  status: "pending" | "selected" | "interview_completed" | "rejected";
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

export type JobPosting = {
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
};

export type JobApplicationPayload = {
  fullName: string;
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
  jdFileName: string;
  jdFileUrl?: string;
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
  zoomJoinUrl: string | null;
  zoomMeetingId: string | null;
  googleEventId: string | null;
  fullscreenWarnings?: number;
  confidenceScore?: number | null;
  eyeContactScore?: number | null;
  finalScore?: number | null;
};
