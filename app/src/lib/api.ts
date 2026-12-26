import axios from "axios";
import { collectPages, type Page } from "./paging";
import { readCandidateStream, type CandidateUpdate } from "./candidate-stream";
import type { Decision } from "@/hooks/use-recruiter-decisions";
import type { BookingProgress, Loop, LoopData } from "@/data/interviewLoops";

import type {
  InterviewMeeting,
  JobApplicationPayload,
  JobPosting,
  CandidateScreeningState,
  JobCodingQuestions,
  PublicJobPosting,
  PipelineStage,
  ProctorSignal,
  ResumeCandidate,
} from "@/types/recruitment";

export type DashboardData = {
  metrics: Record<string, { value: number; change: number }>;
  pipeline: { label: string; value: number }[];
  recentActivity: { id: string; kind: string; title: string; detail: string; occurredAt: string }[];
  recentJobs: { id: string; title: string; applicants: number; status: string; createdOn?: string | null }[];
  topCandidates: { id: string; name: string; role: string; score: number }[];
  upcomingInterviews: { id: string; candidateName: string; role: string; startAt: string; interviewType: string }[];
};

type LoginResponse = {
  authenticated: boolean;
  role: "hr" | "candidate" | "recruiter";
  message: string;
  access_token?: string | null;
  token_type?: "bearer" | null;
  expires_in?: number | null;
};

const envBaseURL = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
const baseURL = envBaseURL || "/api/v1";

export function interviewSocketUrl(meetingId: string, role: string) {
  const url = new URL(baseURL.replace(/\/$/, "") + "/interviews/ws/" + encodeURIComponent(meetingId) + "/" + role, window.location.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";

  return url.href;
}

const api = axios.create({
  baseURL,
  timeout: 60000,
  headers: {
    "Content-Type": "application/json",
  },
});

export type AssignedRole = {
  id:string; title:string; location:string|null; department:string|null;
  assignments: import("@/types/recruitment").RecruiterAssignment[];
  team: import("@/types/recruitment").RecruiterAssignment[];
  candidates:{id:string;name:string;stage:string;sessions:{type:string;name:string;day:string;start:number;booked:boolean;mine:boolean;sessionKey?:string;started?:boolean}[];
    screeningScorecard:ScreeningScorecardResponse|null;
    feedback:Record<string,{ratings:number[];note:string}|null>}[];
};
export type Delivery = {email:string;status:string};
export type BusyTime = {
  id:string; kind:"once"|"weekly"; day:string|null; weekday:number|null;
  startTime:string; endTime:string; timezone:string; label:string; updatedAt:string;
};
export type BusyTimeInput = Omit<BusyTime,"id"|"updatedAt">;
export type AvailabilityResponse = {items:BusyTime[];needsUpdate:boolean;confirmedAt:string|null};
export type AvailabilityNotification = {
  id:string;email:string;name:string;action:"added"|"updated"|"removed";label:string;occurredAt:string;
};
export async function assignedRoles():Promise<AssignedRole[]> {
  return (await api.get("/recruiter-access/workspace")).data;
}
export type ResumeQuestion = { topic: string; question: string; evidence: string };
export type InterviewPrep = {
  resumeText: string;
  questions: ResumeQuestion[];
  fallbackReason?: "unavailable" | "rate_limit" | "configuration" | "unverified";
  regenerationFailed?: boolean;
};
export async function assignedResume(id: string, stage: string, signal: AbortSignal): Promise<Blob> {
  return (await api.get<Blob>(`/recruiter-access/candidates/${encodeURIComponent(id)}/resume`, {
    params: { stage }, responseType: "blob", signal,
  })).data;
}
export async function loadInterviewPrep(id: string, stage: string, signal: AbortSignal, regenerate = false): Promise<InterviewPrep> {
  return (await api.post<InterviewPrep>(`/recruiter-access/candidates/${encodeURIComponent(id)}/questions`, null, {
    params: { stage, regenerate }, signal, timeout: 180000,
  })).data;
}
export async function fetchAvailability():Promise<AvailabilityResponse> {
  return (await api.get("/recruiter-access/availability")).data;
}
export async function saveBusyTime(input:BusyTimeInput,id?:string):Promise<BusyTime> {
  const path="/recruiter-access/availability"+(id?"/"+encodeURIComponent(id):"");
  return (id?await api.put(path,input):await api.post(path,input)).data;
}
export async function deleteBusyTime(id:string):Promise<void> {
  await api.delete("/recruiter-access/availability/"+encodeURIComponent(id));
}
export async function confirmAvailability():Promise<void> {
  await api.post("/recruiter-access/availability/confirm");
}
export async function fetchAvailabilityNotifications():Promise<AvailabilityNotification[]> {
  return (await api.get("/recruiter-access/availability/notifications")).data;
}
export async function markAvailabilityNotificationsRead(ids:string[]):Promise<void> {
  await api.post("/recruiter-access/availability/notifications/read",{ids});
}
export async function setupAccount(token:string,password:string,audience:"recruiter"|"candidate"):Promise<string> {
  const endpoint=audience==="candidate"?"/auth/candidate/setup":"/recruiter-access/setup";
  return (await api.post(endpoint,{token,password})).data.email;
}
export async function saveStageFeedback(id:string,type:string,ratings:number[],note:string) {
  await api.put("/recruiter-access/candidates/"+encodeURIComponent(id)+"/scorecard",{type,ratings,note});
}
export async function roleDelivery(id:string,retry=false):Promise<Delivery[]> {
  const path="/recruiter-access/roles/"+encodeURIComponent(id);
  return (retry ? await api.post(path+"/retry") : await api.get(path+"/delivery")).data;
}

export async function fetchDashboard(): Promise<DashboardData> {
  const response = await api.get<DashboardData>("/dashboard");
  return response.data;
}

export async function getRecruiterDecisions(): Promise<Decision[]> {
  return (await api.get<Decision[]>("/recruiter/decisions")).data;
}

export async function putRecruiterDecision(item: Decision): Promise<Decision> {
  const body = item.kind==="offer"
    ? {expectedRevision:item.revision ?? 0,salary:item.salary,currency:item.currency,status:item.status,startDate:item.startDate}
    : {ratings:item.ratings,note:item.note};
  return (await api.put<Decision>(`/recruiter/decisions/${encodeURIComponent(item.candidateId)}/${item.kind}`, body)).data;
}

// Normalize the API error envelope and old FastAPI responses in one place.
api.interceptors.response.use(response => response, error => {
  const body = error.response?.data;
  if (body && typeof body.message === "string") {
    body.detail ??= body.message;
    error.message = body.message;
  }
  return Promise.reject(error);
});

export type CandidateFilter = {
  after?: string;
  job_id?: string;
  stage?: PipelineStage;
  search?: string;
  compact?: boolean;
  limit?: number;
};

export async function candidatePage(params: CandidateFilter, signal?: AbortSignal) {
  return (await api.get<Page<ResumeCandidate>>("/candidates", {params, signal})).data;
}

export async function candidateChanges(cursor?: string, signal?: AbortSignal) {
  return (await api.get<{items: ResumeCandidate[]; deleted: string[]; cursor: string; more: boolean}>(
    "/candidates/changes", {params: {cursor}, signal},
  )).data;
}

export async function streamCandidates(
  cursor: string | undefined,
  signal: AbortSignal,
  receive: (update: CandidateUpdate<ResumeCandidate>) => void,
) {
  // The server sends a blank line every 20s. Reconnect if the transport stalls.
  const stalled = new AbortController();
  const connection = AbortSignal.any([signal, stalled.signal]);
  let watchdog = 0;
  function activity() {
    window.clearTimeout(watchdog);
    watchdog = window.setTimeout(() => stalled.abort(), 65_000);
  }
  activity();
  try {
    const response = await api.get<ReadableStream<Uint8Array>>("/candidates/stream", {
      params: { cursor }, signal: connection, timeout: 0, adapter: "fetch", responseType: "stream",
      headers: { Accept: "application/x-ndjson" },
    });
    await readCandidateStream(response.data, connection, receive, activity);
  } finally {
    window.clearTimeout(watchdog);
  }
}

// The cross-job pipeline needs a complete index for global counts and search.
// Only initial hydration walks the index. Subsequent updates use the journal.
export async function fetchCandidates(compact: boolean, signal: AbortSignal) {
  return collectPages(after => candidatePage({after, compact, limit: 100}, signal), signal);
}

export async function assignedEvaluation(id: string) {
  return (await api.get<{status: string}>(
    `/recruiter-access/candidates/${encodeURIComponent(id)}/evaluation`,
  )).data;
}

export async function deleteCandidate(candidateId: string): Promise<void> {
  await api.delete(`/candidates/${candidateId}`);
}

export async function deleteArchivedCandidates(): Promise<string[]> {
  const response = await api.delete<{ candidateIds: string[] }>("/candidates/archive");
  return response.data.candidateIds;
}

export type HireEmailStatus = "sent" | "failed" | "invalid_address";

export async function moveCandidate(candidateId: string, stage: PipelineStage, expectedRevision?: number) {
  const response = await api.patch<{ stage: PipelineStage; hireEmail?: HireEmailStatus }>(
    `/candidates/${encodeURIComponent(candidateId)}/stage`, { stage, expectedRevision },
  );
  return response.data.hireEmail;
}

export async function fetchCandidateScreening(candidateId: string): Promise<CandidateScreeningState> {
  const response = await api.get<CandidateScreeningState>(
    `/screening/candidate/${encodeURIComponent(candidateId)}`,
  );
  return response.data;
}

export async function startCandidateScreening(candidateId: string): Promise<CandidateScreeningState> {
  const response = await api.post<CandidateScreeningState>(
    `/screening/candidate/${encodeURIComponent(candidateId)}/start`,
  );
  return response.data;
}

export async function submitCandidateScreening(
  candidateId: string,
  input: {
    answers: {
      questionId: string;
      choiceIndex?: number;
      code?: string;
      language?: "c" | "cpp" | "java" | "python" | "javascript";
    }[];
    proctorSignals: ProctorSignal[];
  },
): Promise<CandidateScreeningState> {
  const response = await api.post<CandidateScreeningState>(
    `/screening/candidate/${encodeURIComponent(candidateId)}/submit`,
    input,
  );
  return response.data;
}

export type ScreeningScorecardResponse = {
  candidateId: string;
  jobId: string;
  jobTitle: string;
  status: "evaluating" | "completed" | "failed";
  scorecard: CandidateScreeningState["scorecard"];
  analysis: CandidateScreeningState["analysis"];
  evaluationError: string | null;
  proctorSignals: ProctorSignal[];
  completedAt: string | null;
};

export async function fetchFailedScreeningIds(): Promise<string[]> {
  const response = await api.get<string[]>("/screening/failed-evaluations");
  return response.data;
}

export async function fetchScreeningScorecard(
  candidateId: string,
): Promise<ScreeningScorecardResponse> {
  const response = await api.get<ScreeningScorecardResponse>(
    `/screening/candidates/${encodeURIComponent(candidateId)}/scorecard`,
  );
  return response.data;
}

export async function retryScreeningScorecard(
  candidateId: string,
): Promise<ScreeningScorecardResponse> {
  const response = await api.post<ScreeningScorecardResponse>(
    `/screening/candidates/${encodeURIComponent(candidateId)}/scorecard/retry`,
  );
  return response.data;
}

export async function fetchJobs(signal?: AbortSignal): Promise<JobPosting[]> {
  return collectPages(async after =>
    (await api.get<Page<JobPosting>>("/jobs", {params: {after}, signal})).data, signal);
}

async function operationResult<T>(operation: string, clear: () => void, progress?: (event: BookingProgress) => void) {
  const deadline = Date.now() + 15 * 60_000;
  const token = getAccessToken();
  let failures = 0;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 1500 + Math.random() * 500));
    if (token !== getAccessToken()) throw new Error("Sign in again to check the result.");
    const response = await api.get<{status: string; result: T; detail?: string; progress?: BookingProgress}>(
      "/jobs/operations/" + encodeURIComponent(operation),
    ).catch(error => {
      if (axios.isAxiosError(error) && !error.response && ++failures < 4) return null;
      throw error;
    });
    if (!response) continue;
    failures = 0;
    const {data} = response;
    if (data.progress) progress?.(data.progress);
    if (data.status === "done") return data.result;
    if (data.status === "failed") {
      clear();
      throw new Error(data.detail || "Operation failed.");
    }
  }
  throw new Error("Still processing. Refresh to check the result before resubmitting.");
}

// Keep only a random key and a hash of the form in this tab. No document or PII is stored.
async function operationKey(kind: string, form: FormData) {
  // Insecure development origins do not implement SubtleCrypto.
  const random = () => Array.from(crypto.getRandomValues(new Uint8Array(24)),
    b => b.toString(16).padStart(2, "0")).join("");
  if (!crypto.subtle) return {value: random(), clear: () => undefined};
  const digest = async (bytes: ArrayBuffer) =>
    Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join("");
  const parts: string[] = [];
  for (const [field, value] of form.entries()) {
    parts.push(field, typeof value === "string" ? value : value.name + await digest(await value.arrayBuffer()));
  }
  const name = "hireflow:" + kind + ":" + await digest(new TextEncoder().encode(JSON.stringify(parts)).buffer);
  try {
    const value = sessionStorage.getItem(name) ?? random();
    sessionStorage.setItem(name, value);
    return {value, clear: () => {
      try { sessionStorage.removeItem(name); } catch { /* Storage was disabled. */ }
    }};
  } catch {
    return {value: random(), clear: () => undefined};
  }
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
  jdFile?: File;
  cloneFromJobId?: string;
  assignments?: JobPosting["assignments"];
  bulkResumes?: File[];
  interviewRounds?: (string | { name?: string })[];
  assessmentPlan?: JobPosting["assessmentPlan"];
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
  if (input.cloneFromJobId) formData.append("cloneFromJobId", input.cloneFromJobId);
  if (input.jdFile) formData.append("jdFile", input.jdFile);
  if (input.assignments) formData.append("assignments", JSON.stringify(input.assignments));
  for (const file of input.bulkResumes ?? []) {
    formData.append("bulkResumes", file);
  }
  if (input.interviewRounds) {
    formData.append("interviewRounds", JSON.stringify(input.interviewRounds));
  }
  formData.append("assessmentPlan", JSON.stringify(input.assessmentPlan ?? ["aptitude", "verbal", "coding"]));

  const key = await operationKey("job", formData);
  const response = await api.post<{operation: string}>("/jobs", formData, {
    timeout: 120000,
    headers: { "Content-Type": "multipart/form-data", Prefer: "respond-async", "Idempotency-Key": key.value },
  });
  const result = await operationResult<JobPosting>(response.data.operation, key.clear);
  key.clear();
  return result;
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
  isActive?: boolean;
  requiredAts: number;
  jdFile?: File | null;
  assignments?: JobPosting["assignments"];
  bulkResumes?: File[];
  interviewRounds?: (string | { name?: string })[];
  assessmentPlan?: JobPosting["assessmentPlan"];
}): Promise<JobPosting & { archivedCandidateIds?: string[] }> {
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
  if (input.isActive !== undefined) {
    formData.append("isActive", String(input.isActive));
  }
  formData.append("requiredAts", String(input.requiredAts));
  if (input.jdFile) {
    formData.append("jdFile", input.jdFile);
  }
  if (input.assignments) formData.append("assignments", JSON.stringify(input.assignments));
  for (const file of input.bulkResumes ?? []) {
    formData.append("bulkResumes", file);
  }
  if (input.interviewRounds) {
    formData.append("interviewRounds", JSON.stringify(input.interviewRounds));
  }
  formData.append("assessmentPlan", JSON.stringify(input.assessmentPlan ?? ["aptitude", "verbal", "coding"]));

  const response = await api.put<JobPosting>(`/jobs/${input.jobId}`, formData, {
    timeout: 600000,
    headers: { "Content-Type": "multipart/form-data" },
  });
  return response.data;
}

export async function deleteJob(jobId: string): Promise<string[]> {
  const response = await api.delete<{ archivedCandidateIds: string[] }>(
    `/jobs/${encodeURIComponent(jobId)}`,
  );
  return response.data.archivedCandidateIds;
}

export async function fetchJobCodingQuestions(
  jobId: string,
): Promise<JobCodingQuestions> {
  const response = await api.get<JobCodingQuestions>(
    `/jobs/${encodeURIComponent(jobId)}/coding-questions`,
  );
  return response.data;
}

export async function regenerateJobCodingQuestions(
  jobId: string,
): Promise<JobCodingQuestions> {
  const response = await api.post<JobCodingQuestions>(
    `/jobs/${encodeURIComponent(jobId)}/coding-questions/regenerate`, null, { timeout: 240000 },
  );
  return response.data;
}

export async function saveCodingSelection(jobId: string, version: string | null, ids: string[]) {
  const response = await api.put<JobCodingQuestions>(
    `/jobs/${encodeURIComponent(jobId)}/coding-questions`, {version, ids},
  );
  return response.data;
}

export async function prepareJobQuestions(jobId: string) {
  const response = await api.post<JobCodingQuestions>(
    `/jobs/${encodeURIComponent(jobId)}/questions/prepare`, null, {timeout: 600000},
  );
  return response.data;
}

export async function getPublicJob(applySlug: string): Promise<PublicJobPosting> {
  const response = await api.get<PublicJobPosting>(`/jobs/public/${applySlug}`);
  return response.data;
}


export async function submitJobApplication(applySlug: string, payload: JobApplicationPayload): Promise<void> {
  const formData = new FormData();
  formData.append("fullName", payload.fullName);
  if (payload.gender) formData.append("gender", payload.gender);
  if (payload.dateOfBirth) formData.append("dateOfBirth", payload.dateOfBirth);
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

  const key = await operationKey("application-" + applySlug, formData);
  const requestKey = key.value;
  const base = "/jobs/public/" + encodeURIComponent(applySlug);
  if (import.meta.env.VITE_DIRECT_RESUME_UPLOAD === "true" && crypto.subtle) {
    const bytes = await payload.resume.arrayBuffer();
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      byte => byte.toString(16).padStart(2, "0")).join("");
    const {data} = await api.post<{url: string; ticket: string}>(base + "/resume-upload",
      {size: bytes.byteLength, sha256}, {headers: {"Idempotency-Key": requestKey}});
    // Do not forward the application's Authorization header to object storage.
    const uploaded = await fetch(data.url, {
      method: "PUT", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      headers: {"Content-Type": "application/pdf", "x-upsert": "false"},
      body: payload.resume, signal: AbortSignal.timeout(60_000),
    });
    if (!uploaded.ok) throw new Error("Resume upload failed. Please try again.");
    formData.delete("resume");
    formData.set("resumeTicket", data.ticket);
  }
  await api.post(base + "/apply", formData, {
    headers: { "Content-Type": "multipart/form-data", "Idempotency-Key": requestKey, Prefer: "respond-async" },
    timeout: 60000,
  });
  key.clear();
}

export async function loginWithCredentials(username: string, password: string): Promise<LoginResponse> {
  const response = await api.post<LoginResponse>("/auth/login", {
    username,
    password,
  });
  if (response.data.authenticated && response.data.access_token) {
    setHrAuthToken(response.data.access_token);
  }
  return response.data;
}

export async function candidateLogin(username: string, password: string): Promise<{
  access_token: string;
  token_type: string;
  expires_in: number;
}> {
  const response = await api.post("/auth/candidate/login", {username,password});
  
  if (response.data.access_token) setAuthToken(response.data.access_token);
  return response.data;
}

export function clearCandidateTokens(): void {
  localStorage.removeItem("candidateAccessToken");
  localStorage.removeItem("candidateRefreshToken");
  localStorage.removeItem("tokenExpiresAt");
  setAuthToken(null);
}

export function setAuthToken(token: string | null): void {
  if (token) {
    api.defaults.headers.common["Authorization"] = `Bearer ${token}`;
  } else {
    delete api.defaults.headers.common["Authorization"];
  }
}

export function setHrAuthToken(token: string | null): void {
  setAuthToken(token);
}

export function getAccessToken(): string | null {
  const authorization = api.defaults.headers.common["Authorization"];
  return typeof authorization === "string" && authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : null;
}

export async function verifyCandidateToken(): Promise<{valid:boolean; candidateId:string; email:string}> {
  return (await api.post("/auth/candidate/validate")).data;
}

export type Service = "google-calendar" | "zoom";
type Connection = {configured:boolean; connected:boolean; accountEmail:string | null; setupError?:string; redirectUri?:string};
export type ConnectionStatus = Record<Service, Connection> & {email:string; role:"hr"};

export async function getConnections() {
  return (await api.get<ConnectionStatus>("/integrations/status")).data;
}

type ConnectionStart = {authorization_url:string} | {launch_url:string; ticket:string};

export async function connectAccount(service:Service) {
  const {data} = await api.get<ConnectionStart>(`/integrations/${service}/auth-url`, {withCredentials:true});
  return data;
}

export async function disconnectAccount(service:Service) {
  await api.delete(`/integrations/${service}`);
}

export async function fetchInterviews(): Promise<InterviewMeeting[]> {
  const response = await api.get<{ items: InterviewMeeting[] }>("/interviews");
  return response.data.items;
}

export async function prepareLoops():Promise<LoopData> {
  const response = await api.post<LoopData>("/interviews/loops/prepare");
  return response.data;
}
export async function fetchMyOnsitePlan(candidateId: string): Promise<Loop | null> {
  const {data} = await api.post<Loop | null>(`/interviews/candidate/${encodeURIComponent(candidateId)}/onsite-plan`);
  return data;
}
async function readBooking(stream:ReadableStream<Uint8Array>, report:(progress:BookingProgress)=>void):Promise<Loop> {
  const reader=stream.getReader();
  const decoder=new TextDecoder();
  let pending="";
  try {
    while(true) {
      const {value,done}=await reader.read();
      const lines=(pending+decoder.decode(value,{stream:!done})).split("\n");
      pending=done ? "" : lines.pop()!;
      for(const line of lines) {
        if(!line.trim()) continue;
        const event=JSON.parse(line);
        if(event.detail) throw new Error(event.detail);
        if(event.result) return event.result;
        if(event.candidateId) return event;
        if(event.stage) report(event);
      }
      if(done) throw new Error("Connection lost. Refresh the timeline to check whether it was booked.");
    }
  } finally {
    reader.releaseLock();
  }
}

export async function saveLoop(loop:Loop,onProgress?:(progress:BookingProgress)=>void):Promise<Loop> {
  const {sessions, booked, version} = loop;
  const path = "/interviews/loops/"+encodeURIComponent(loop.candidateId);
  if (booked && onProgress && !loop.suggest && import.meta.env.VITE_DURABLE_BOOKING === "true") {
    const form = new FormData();
    form.set("timeline", JSON.stringify({sessions, version}));
    const key = await operationKey("book-" + loop.candidateId, form);
    const {data} = await api.put<{operation:string}>(path, {sessions, booked, version},
      {headers: {Prefer: "respond-async", "Idempotency-Key": key.value}});
    const result = await operationResult<Loop>(data.operation, key.clear, onProgress);
    key.clear();
    return result;
  }
  if(booked && onProgress && !loop.suggest) {
    const response=await api.put<ReadableStream<Uint8Array>>(path,{sessions,booked,version},{
      headers:{Accept:"application/x-ndjson"}, adapter:"fetch", responseType:"stream", timeout:300000
    });
    return readBooking(response.data,onProgress);
  }
  const response = loop.suggest
    ? await api.post<Loop>(path+"/suggest", null, {params:{version}, timeout:120000})
     : await api.put<Loop>(path, {sessions,booked,version,
        confirmCancellation:loop.confirmCancellation===true,
        confirmRecovery:loop.confirmRecovery===true,confirmManualCancellation:loop.confirmManualCancellation===true,detachZoom:loop.detachZoom===true}, {timeout:300000});
  return response.data;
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

export async function startAssignedSession(candidateId:string, sessionKey:string) {
  const path="/recruiter-access/candidates/"+encodeURIComponent(candidateId)+"/sessions/"+encodeURIComponent(sessionKey)+"/start";
  return (await api.post<{zoomJoinUrl:string}>(path)).data.zoomJoinUrl;
}

export async function recruiterRooms(candidateId:string):Promise<InterviewMeeting[]> {
  return (await api.get("/recruiter-access/candidates/"+encodeURIComponent(candidateId)+"/rooms")).data;
}

export async function startInterviewMeeting(meetingId: string): Promise<InterviewMeeting> {
  const response = await api.post<InterviewMeeting>(`/interviews/${meetingId}/start`);
  return response.data;
}

export async function completeInterviewMeeting(meetingId: string, notes=""): Promise<InterviewMeeting> {
  const response = await api.post<InterviewMeeting>(`/interviews/${meetingId}/complete`,{notes});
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

export async function getMeetingResumeQuestions(meetingId: string): Promise<{ questions: unknown[]; codingTicket?: string }> {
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

export async function loadRoundQuestions(jobId: string, roundName: string, candidateId: string) {
  const result = await api.post<{ questions: unknown[]; codingTicket?: string; remainingSeconds: number }>(
    "/interviews/round-questions", { jobId, roundName, candidateId },
  );
  return result.data;
}

export async function evaluateCode(input: {
  type: string;
  code: string;
  test_cases: {input:string;output?:string}[];
  language?: string;
  schema_sql?: string;
}): Promise<import("@/components/CodingAssessment/types").EvalResult> {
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
  codingTicket?: string;
  solutions?: Record<string, {code:string; language:string}>;
  candidateId: string;
  jobId: string;
  roundName: string;
  roundIndex: number;
  answers?: (number | null)[];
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
