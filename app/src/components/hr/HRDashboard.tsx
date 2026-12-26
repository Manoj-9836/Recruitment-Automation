import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from "react";
import axios from "axios";
import { toast } from "react-toastify";
import type {
  InterviewMeeting,
  JobPosting,
  ResumeCandidate,
} from "@/types/recruitment";
import {
  deleteArchivedCandidates,
  deleteCandidate,
  fetchInterviews,
  moveCandidate,
  prepareLoops,
  saveLoop,
} from "@/lib/api";
import {
  fetchAvailabilityNotifications,
  markAvailabilityNotificationsRead,
  type AvailabilityNotification,
} from "@/lib/api";
import type { BookingProgress, Loop, LoopData } from "@/data/interviewLoops";
import { toDossier, type Stage } from "@/data/hiringDesk";
import HiringWorkspace from "./HiringWorkspace";
import JobDesk from "./JobDesk";
import "./recruiter-workspace.css";

interface Props {
  resumes: ResumeCandidate[];
  setResumes: Dispatch<SetStateAction<ResumeCandidate[]>>;
  jobs: JobPosting[];
  setJobs: Dispatch<SetStateAction<JobPosting[]>>;
  onLogout: () => void;
}

interface AvailabilityNoticeToastProps {
  notifications: AvailabilityNotification[];
  onMarkRead: () => Promise<boolean>;
}

function AvailabilityNoticeToast({
  notifications,
  onMarkRead,
}: AvailabilityNoticeToastProps) {
  const [saving, setSaving] = useState(false);

  async function markRead() {
    setSaving(true);
    if (!(await onMarkRead())) setSaving(false);
  }

  return (
    <div className="availability-toast" role="status">
      <div className="availability-toast__content">
        <b>Availability updated</b>
        <ul>
          {notifications.map((item) => (
            <li key={item.id}>
              {item.name} {item.action} a busy-time block: “{item.label}”.
            </li>
          ))}
        </ul>
      </div>
      <button
        type="button"
        className="availability-toast__action"
        disabled={saving}
        onClick={() => void markRead()}
      >
        {saving ? "Saving…" : "Mark as read"}
      </button>
    </div>
  );
}

export default function HRDashboard({
  resumes,
  jobs,
  setResumes,
  setJobs,
  onLogout,
}: Props) {
  const [meetings, setMeetings] = useState<InterviewMeeting[]>([]);
  const [meetingError, setMeetingError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [plans,setPlans] = useState<LoopData>({items:[],blocks:[]});
  const [planError,setPlanError] = useState(false);
  const eligible = resumes.filter(c=>["Interview","Onsite"].includes(toDossier(c).stage)).map(c=>c.id).sort().join("|");
  const hasCandidates = resumes.length > 0;
  const reloadMeetings = useCallback(async () => {
    try {
      setMeetings(await fetchInterviews());
      setMeetingError(false);
    } catch {
      setMeetingError(true);
    }
  }, []);
  useEffect(()=>{
    if (!hasCandidates) return;
    let active=true;
    prepareLoops().then(data=>{if(active){setPlans(data);setPlanError(false);}}).catch(()=>{if(active)setPlanError(true);});
    return ()=>{active=false;};
  },[eligible,retry,hasCandidates,jobs]);
  async function changePlan(loop:Loop,onProgress?:(progress:BookingProgress)=>void) {
    try {
      const saved=await saveLoop(loop,onProgress);
      setPlans(data=>({...data,items:data.items.map(item=>item.candidateId===saved.candidateId?saved:item)}));
      if (loop.suggest) {
        setRetry(n=>n+1);
      } else {
        await reloadMeetings();
      }
      return saved;
    } catch(error) {setRetry(n=>n+1);throw error;}
  }
  useEffect(() => {
    let active = true;
    fetchInterviews().then(items => {
      if (active) { setMeetings(items); setMeetingError(false); }
    }).catch(() => { if (active) setMeetingError(true); });
    return () => { active = false; };
  }, [retry, jobs]);
  const markAvailabilityRead = useCallback(async (ids: string[]): Promise<boolean> => {
    try {
      await markAvailabilityNotificationsRead(ids);
      toast.dismiss("availability-notifications");
      return true;
    } catch {
      toast.error("Could not dismiss recruiter availability updates. Try again.");
      return false;
    }
  }, []);
  useEffect(()=>{
    let active=true;
    fetchAvailabilityNotifications().then(rows=>{
      if(active&&rows.length) {
        toast(
          <AvailabilityNoticeToast
            notifications={rows}
            onMarkRead={() => markAvailabilityRead(rows.map((item) => item.id))}
          />,
          {
            toastId: "availability-notifications",
            autoClose: false,
            closeOnClick: false,
            style: { width: "440px", maxWidth: "calc(100vw - 24px)" },
          },
        );
      }
    }).catch(()=>{
      if(active) {
        toast.error("Recruiter availability updates could not be loaded.", {
          toastId: "availability-notifications-error",
          autoClose: false,
        });
      }
    });
    return ()=>{active=false;};
  },[markAvailabilityRead]);
  async function move(id: string, stage: Stage) {
    try {
      const version = resumes.find(person => person.id === id)?.revision;
      const hireEmail = await moveCandidate(id, stage, version);
      setResumes((prev) => {
        const p = prev.find((p) => p.id === id);
        if (p?.revision && version && p.revision > version) return prev;
        return p
          ? [{ ...p, revision: version && version + 1, pipelineStage: stage, stageEnteredAt:new Date().toISOString() }, ...prev.filter((v) => v.id !== id)]
          : prev;
      });
      return hireEmail;
    } catch (error) {
      const detail = axios.isAxiosError<{ detail?: string }>(error)
        ? error.response?.data.detail ?? error.message
        : error instanceof Error
          ? error.message
          : "Unknown error";
      throw new Error(detail);
    }
  }
  function archiveCandidates(candidateIds: string[]) {
    const archivedIds = new Set(candidateIds);
    const stageEnteredAt = new Date().toISOString();
    setResumes((prev) =>
      prev.map((candidate) =>
        archivedIds.has(candidate.id)
          ? { ...candidate, pipelineStage: "Archived", stageEnteredAt }
          : candidate,
      ),
    );
  }
  async function removeCandidate(id: string) {
    await deleteCandidate(id);
    setResumes((prev) => prev.filter((candidate) => candidate.id !== id));
  }
  async function removeArchivedCandidates() {
    const candidateIds = await deleteArchivedCandidates();
    const deletedIds = new Set(candidateIds);
    setResumes((prev) =>
      prev.filter((candidate) => !deletedIds.has(candidate.id)),
    );
    return candidateIds;
  }
  return (
    <>
    <HiringWorkspace
      people={resumes.map(toDossier)}
      jobs={jobs}
      meetings={meetings}
      plans={plans} onPlan={changePlan} planError={planError}
      onMove={move}
      onAccount={onLogout}
      meetingError={meetingError}
      reloadMeetings={() => setRetry((n) => n + 1)}
      jobsPage={(openApplicant) => (
        <JobDesk
          onOpenApplicant={openApplicant}
          jobs={jobs}
          people={resumes.map(toDossier)}
          onChange={setJobs}
          onCandidatesArchived={archiveCandidates}
        />
      )}
      onDeleteCandidate={removeCandidate}
      onDeleteArchived={removeArchivedCandidates}
    />
    </>
  );
}
