import axios from "axios";

import type {
  InterviewMeeting,
  JobApplicationPayload,
  JobPosting,
  PublicJobPosting,
  ResumeCandidate,
} from "@/types/recruitment";

type ListResponse<T> = {
  items: T[];
};

type LoginResponse = {
  authenticated: boolean;
  role: "hr" | "candidate";
  message: string;
};

const envBaseURL = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
const baseURL = envBaseURL || "/api/v1";

const api = axios.create({
  baseURL,
  timeout: 60000,
  headers: {
    "Content-Type": "application/json",
  },
});

// Debug: expose baseURL for runtime checks
console.debug("API baseURL:", api.defaults.baseURL);

export async function fetchCandidates(): Promise<ResumeCandidate[]> {
  const response = await api.get<ListResponse<ResumeCandidate>>("/candidates");
  return response.data.items;
}

export async function saveCandidates(items: ResumeCandidate[]): Promise<ResumeCandidate[]> {
  const response = await api.put<ListResponse<ResumeCandidate>>("/candidates", { items });
  return response.data.items;
}

export async function deleteCandidate(candidateId: string): Promise<void> {
  await api.delete(`/candidates/${candidateId}`);
}

export async function fetchJobs(): Promise<JobPosting[]> {
  const response = await api.get<ListResponse<JobPosting>>("/jobs");
  return response.data.items;
}

export async function saveJobs(items: JobPosting[]): Promise<JobPosting[]> {
  const response = await api.put<ListResponse<JobPosting>>("/jobs", { items });
  return response.data.items;
}

export async function createJob(input: {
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
  jdFile: File;
  bulkResumes?: File[];
  interviewRounds?: (string | { name?: string })[];
}): Promise<JobPosting> {
  const formData = new FormData();
  formData.append("title", input.title);
  formData.append("department", input.department ?? "Engineering");
  formData.append("location", input.location ?? "Remote");
  formData.append("workType", input.workType ?? "Full-time");
  if (input.experienceMin !== undefined && input.experienceMin !== null) {
    formData.append("experienceMin", String(input.experienceMin));
  }
  if (input.experienceMax !== undefined && input.experienceMax !== null) {
    formData.append("experienceMax", String(input.experienceMax));
  }
  if (input.salaryCurrency) {
    formData.append("salaryCurrency", input.salaryCurrency);
  }
  if (input.salaryMin !== undefined && input.salaryMin !== null) {
    formData.append("salaryMin", String(input.salaryMin));
  }
  if (input.salaryMax !== undefined && input.salaryMax !== null) {
    formData.append("salaryMax", String(input.salaryMax));
  }
  if (input.applicationDeadline) {
    formData.append("applicationDeadline", input.applicationDeadline);
  }
  formData.append("requiredAts", String(input.requiredAts));
  formData.append("jdFile", input.jdFile);
  for (const file of input.bulkResumes ?? []) {
    formData.append("bulkResumes", file);
  }
  if (input.interviewRounds) {
    formData.append("interviewRounds", JSON.stringify(input.interviewRounds));
  }

  const response = await api.post<JobPosting>("/jobs", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return response.data;
}

export async function updateJob(input: {
  jobId: string;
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
  jdFile?: File | null;
  bulkResumes?: File[];
  interviewRounds?: (string | { name?: string })[];
}): Promise<JobPosting> {
  const formData = new FormData();
  formData.append("title", input.title);
  formData.append("department", input.department ?? "Engineering");
  formData.append("location", input.location ?? "Remote");
  formData.append("workType", input.workType ?? "Full-time");
  if (input.experienceMin !== undefined && input.experienceMin !== null) {
    formData.append("experienceMin", String(input.experienceMin));
  }
  if (input.experienceMax !== undefined && input.experienceMax !== null) {
    formData.append("experienceMax", String(input.experienceMax));
  }
  if (input.salaryCurrency) {
    formData.append("salaryCurrency", input.salaryCurrency);
  }
  if (input.salaryMin !== undefined && input.salaryMin !== null) {
    formData.append("salaryMin", String(input.salaryMin));
  }
  if (input.salaryMax !== undefined && input.salaryMax !== null) {
    formData.append("salaryMax", String(input.salaryMax));
  }
  if (input.applicationDeadline) {
    formData.append("applicationDeadline", input.applicationDeadline);
  }
  formData.append("requiredAts", String(input.requiredAts));
  if (input.jdFile) {
    formData.append("jdFile", input.jdFile);
  }
  for (const file of input.bulkResumes ?? []) {
    formData.append("bulkResumes", file);
  }
  if (input.interviewRounds) {
    formData.append("interviewRounds", JSON.stringify(input.interviewRounds));
  }

  const response = await api.put<JobPosting>(`/jobs/${input.jobId}`, formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return response.data;
}

export async function deleteJob(jobId: string): Promise<void> {
  await api.delete(`/jobs/${jobId}`);
}

export async function getPublicJob(applySlug: string): Promise<PublicJobPosting> {
  const response = await api.get<PublicJobPosting>(`/jobs/public/${applySlug}`);
  return response.data;
}

export async function submitJobApplication(applySlug: string, payload: JobApplicationPayload): Promise<void> {
  const formData = new FormData();
  formData.append("fullName", payload.fullName);
  formData.append("email", payload.email);
  formData.append("phone", payload.phone ?? "");
  formData.append("location", payload.location ?? "");
  formData.append("totalExperience", payload.totalExperience ?? "");
  formData.append("currentCompany", payload.currentCompany ?? "");
  formData.append("linkedinUrl", payload.linkedinUrl ?? "");
  formData.append("portfolioUrl", payload.portfolioUrl ?? "");
  formData.append("education", payload.education ?? "");
  formData.append("professionalSummary", payload.professionalSummary ?? "");
  formData.append("resume", payload.resume);
  if (payload.profilePhoto) {
    formData.append("profilePhoto", payload.profilePhoto);
  }

  await api.post(`/jobs/public/${applySlug}/apply`, formData, {
    headers: { "Content-Type": "multipart/form-data" },
    timeout: 60000,
  });
}

export async function loginWithCredentials(username: string, password: string): Promise<LoginResponse> {
  const response = await api.post<LoginResponse>("/auth/login", {
    username,
    password,
  });
  return response.data;
}

export async function authorizeCandidateForTest(
  candidateId: string,
  smtpSettings?: {
    smtpHost: string;
    smtpPort: string;
    smtpUsername: string;
    smtpPassword: string;
    smtpFromAddress: string;
  },
): Promise<{
  success: boolean;
  message: string;
  candidateId: string;
  email?: string;
  password?: string;
}> {
  const parsedPort = Number.parseInt(smtpSettings?.smtpPort ?? "", 10);
  const response = await api.post("/candidates/authorize", {
    candidateId,
    smtpHost: smtpSettings?.smtpHost,
    smtpPort: Number.isFinite(parsedPort) ? parsedPort : undefined,
    smtpUsername: smtpSettings?.smtpUsername,
    smtpPassword: smtpSettings?.smtpPassword,
    smtpFromAddress: smtpSettings?.smtpFromAddress,
  });
  return response.data;
}

export async function candidateLogin(username: string, password: string): Promise<{
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
}> {
  const response = await api.post("/auth/candidate/login", undefined, {
    params: { username, password },
  });
  
  // Store tokens in localStorage and set Authorization header
  if (response.data.access_token) {
    setAuthToken(response.data.access_token);
    localStorage.setItem("candidateRefreshToken", response.data.refresh_token);
    localStorage.setItem("tokenExpiresAt", new Date(Date.now() + response.data.expires_in * 1000).toISOString());
  }
  
  return response.data;
}

export async function refreshCandidateToken(refreshToken: string): Promise<{
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
}> {
  const response = await api.post("/auth/candidate/refresh", undefined, {
    params: { refresh_token: refreshToken },
  });
  
  // Update stored tokens
  if (response.data.access_token) {
    localStorage.setItem("candidateAccessToken", response.data.access_token);
    localStorage.setItem("candidateRefreshToken", response.data.refresh_token);
    localStorage.setItem("tokenExpiresAt", new Date(Date.now() + response.data.expires_in * 1000).toISOString());
  }
  
  return response.data;
}

export function getCandidateToken(): string | null {
  return localStorage.getItem("candidateAccessToken");
}

export function getCandidateRefreshToken(): string | null {
  return localStorage.getItem("candidateRefreshToken");
}

export function clearCandidateTokens(): void {
  localStorage.removeItem("candidateAccessToken");
  localStorage.removeItem("candidateRefreshToken");
  localStorage.removeItem("tokenExpiresAt");
  delete api.defaults.headers.common["Authorization"];
}

export function setAuthToken(token: string | null): void {
  if (token) {
    api.defaults.headers.common["Authorization"] = `Bearer ${token}`;
    localStorage.setItem("candidateAccessToken", token);
  } else {
    delete api.defaults.headers.common["Authorization"];
    clearCandidateTokens();
  }
}

export function isTokenExpired(): boolean {
  const expiresAt = localStorage.getItem("tokenExpiresAt");
  if (!expiresAt) return true;
  return new Date(expiresAt) < new Date();
}

export async function verifyCandidateToken(token: string): Promise<{
  valid: boolean;
  candidateId: string;
  email: string;
  expiresAt: string;
}> {
  const response = await api.post("/auth/candidate/validate", undefined, {
    params: { token },
  });
  return response.data;
}

export async function getZoomAuthorizationUrl(): Promise<{
  authorization_url: string;
  redirect_url: string;
}> {
  const response = await api.get("/integrations/zoom/auth-url");
  return response.data;
}

export async function getGoogleCalendarAuthorizationUrl(): Promise<{
  authorization_url: string;
  redirect_url: string;
}> {
  const response = await api.get("/integrations/google-calendar/auth-url");
  return response.data;
}

export async function fetchInterviews(): Promise<InterviewMeeting[]> {
  const response = await api.get<{ items: InterviewMeeting[] }>("/interviews");
  return response.data.items;
}

export async function fetchCandidateInterviews(candidateId: string): Promise<InterviewMeeting[]> {
  const response = await api.get<{ items: InterviewMeeting[] }>(`/interviews/candidate/${candidateId}`);
  return response.data.items;
}

export type ShortlistedCandidate = {
  candidateId: string;
  candidateName: string;
  candidateEmail: string;
  jobRole: string;
  averageScore: number;
};

export async function getShortlistedSummary(threshold = 85): Promise<{
  count: number;
  threshold: number;
  items: ShortlistedCandidate[];
}> {
  const response = await api.get("/interviews/shortlisted-summary", { params: { threshold } });
  return response.data;
}

export async function scheduleShortlistedInterviews(input?: {
  threshold?: number;
  durationMinutes?: number;
  timezone?: string;
  workStartHour?: number;
  workEndHour?: number;
  breakMinutes?: number;
  interviewType?: "tr" | "hr";
}): Promise<{
  scheduledCount: number;
  failedCount: number;
  meetings: InterviewMeeting[];
  failed: string[];
}> {
  const response = await api.post("/interviews/schedule-shortlisted", {
    threshold: input?.threshold ?? 85,
    durationMinutes: input?.durationMinutes ?? 30,
    timezone: input?.timezone ?? "UTC",
    workStartHour: input?.workStartHour ?? 9,
    workEndHour: input?.workEndHour ?? 17,
    breakMinutes: input?.breakMinutes ?? 30,
    interviewType: input?.interviewType ?? "tr",
  });
  return response.data;
}

export async function scheduleInterview(input: {
  candidateId: string;
  durationMinutes?: number;
  timezone?: string;
  workStartHour?: number;
  workEndHour?: number;
  interviewType?: "tr" | "hr";
}): Promise<InterviewMeeting> {
  const response = await api.post<InterviewMeeting>("/interviews/schedule", {
    candidateId: input.candidateId,
    durationMinutes: input.durationMinutes ?? 30,
    timezone: input.timezone ?? "UTC",
    workStartHour: input.workStartHour ?? 9,
    workEndHour: input.workEndHour ?? 17,
    interviewType: input.interviewType ?? "hr",
  });
  return response.data;
}

export async function startInterviewMeeting(meetingId: string): Promise<InterviewMeeting> {
  const response = await api.post<InterviewMeeting>(`/interviews/${meetingId}/start`);
  return response.data;
}

export async function completeInterviewMeeting(meetingId: string): Promise<InterviewMeeting> {
  const response = await api.post<InterviewMeeting>(`/interviews/${meetingId}/complete`);
  return response.data;
}

export async function reportInterviewWarning(
  meetingId: string,
  input?: { actor?: string; reason?: string },
): Promise<{ meetingId: string; fullscreenWarnings: number }> {
  const response = await api.post<{ meetingId: string; fullscreenWarnings: number }>(
    `/interviews/${meetingId}/warnings`,
    {
      actor: input?.actor ?? "candidate",
      reason: input?.reason ?? "fullscreen-exit",
    },
  );
  return response.data;
}

export async function saveInterviewAnalytics(
  meetingId: string,
  input: {
    confidenceScore?: number;
    eyeContactScore?: number;
    finalScore?: number;
    source?: string;
  },
): Promise<InterviewMeeting> {
  const response = await api.post<InterviewMeeting>(`/interviews/${meetingId}/analytics`, {
    confidenceScore: input.confidenceScore,
    eyeContactScore: input.eyeContactScore,
    finalScore: input.finalScore,
    source: input.source ?? "candidate",
  });
  return response.data;
}

export async function getMeetingResumeQuestions(meetingId: string): Promise<{ questions: unknown[] }> {
  const response = await api.get<{ questions: unknown[] }>(`/interviews/${meetingId}/resume-questions`);
  return response.data;
}

export async function updateInterview(
  meetingId: string,
  input: { startAt: string; endAt: string; timezone?: string },
): Promise<InterviewMeeting> {
  const response = await api.patch<InterviewMeeting>(`/interviews/${meetingId}`, {
    startAt: input.startAt,
    endAt: input.endAt,
    timezone: input.timezone ?? "UTC",
  });
  return response.data;
}

export async function deleteInterview(meetingId: string): Promise<{ ok: boolean; message: string }> {
  const response = await api.delete<{ ok: boolean; message: string }>(`/interviews/${meetingId}`);
  return response.data;
}

export async function generateInterviewQuestions(jobId: string, roundName: string): Promise<{ questions: unknown[] }> {
  if (!jobId || typeof jobId !== "string") {
    console.error("generateInterviewQuestions called with invalid jobId:", jobId);
    throw new Error("Invalid jobId provided to generateInterviewQuestions");
  }
  console.debug("generateInterviewQuestions ->", { baseURL: api.defaults.baseURL, jobId, roundName });
  // Retry transient failures a couple times to handle flaky network/extension interference
  const maxAttempts = 3;
  let attempt = 0;
  let lastErr: unknown = null;
  while (attempt < maxAttempts) {
    attempt += 1;
    try {
      const response = await api.post("/interviews/generate-questions", { jobId, roundName });
      return response.data;
    } catch (err) {
      lastErr = err;
      // If this was the last attempt, rethrow a clearer error
      if (attempt >= maxAttempts) {
        console.error("generateInterviewQuestions failed after retries:", err);
        // Wrap axios/network errors into a user-friendly message
        const message = err?.message || String(err) || "Unknown error";
        throw new Error(`Failed to generate questions: ${message}`);
      }
      // small backoff before retrying
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
  throw lastErr;
}

export async function getCodingQuestions(jobId: string, roundName: string): Promise<{ questions: unknown[] }> {
  return generateInterviewQuestions(jobId, roundName);
}

export async function evaluateCode(input: {
  type: string;
  code: string;
  test_cases: unknown[];
  schema_sql?: string;
}): Promise<unknown> {
  const response = await api.post("/coding/evaluate", input);
  return response.data;
}

// ─────────────────────────────────────────────
// ROUND SCORES API
// ─────────────────────────────────────────────

export interface RoundScore {
  id: string;
  candidateId: string;
  jobId: string;
  roundName: string;
  roundIndex: number;
  correctAnswers: number;
  totalQuestions: number;
  percentage: number;
  isCompleted: boolean;
  completedAt: string;
}

export interface RoundScoreSubmitInput {
  candidateId: string;
  jobId: string;
  roundName: string;
  roundIndex: number;
  correctAnswers: number;
  totalQuestions: number;
  percentage: number;
}

export async function submitRoundScore(input: RoundScoreSubmitInput): Promise<RoundScore> {
  const response = await api.post<RoundScore>("/interviews/round-scores", input);
  return response.data;
}

export async function getCandidateRoundScores(candidateId: string, jobId?: string): Promise<RoundScore[]> {
  const params = jobId ? { job_id: jobId } : {};
  const response = await api.get<{ items: RoundScore[] }>(`/interviews/round-scores/${candidateId}`, { params });
  return response.data.items;
}

export async function getJobRoundScores(jobId: string): Promise<RoundScore[]> {
  const response = await api.get<{ items: RoundScore[] }>(`/interviews/round-scores/job/${jobId}`);
  return response.data.items;
}

export async function deleteRoundScore(scoreId: string): Promise<void> {
  await api.delete(`/interviews/round-scores/${scoreId}`);
}

export async function resetCandidateResults(candidateId: string, jobId: string): Promise<void> {
  await api.delete(`/interviews/round-scores/candidate/${candidateId}/job/${jobId}`);
}
