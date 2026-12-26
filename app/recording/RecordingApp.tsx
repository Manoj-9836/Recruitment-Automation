import { useState } from "react";
import { ToastContainer, toast } from "react-toastify";
import JobApplicationForm from "@/components/auth/JobApplicationForm";
import HiringWorkspace from "@/components/hr/HiringWorkspace";
import JobDesk from "@/components/hr/JobDesk";
import { makeSampleMeetings, stages, type Dossier, type Stage } from "@/data/hiringDesk";
import { sampleLoops, type Loop } from "@/data/interviewLoops";
import type { CandidateGender, JobPosting } from "@/types/recruitment";
import profiles from "./profiles.json";

const job: JobPosting = {
  id: "recording-sde",
  title: "Software Development Engineer",
  location: "Hyderabad",
  department: "Engineering",
  workType: "Full-time",
  requiredAts: 70,
  experienceMin: 0,
  experienceMax: 4,
  jdFileName: "",
  isActive: true,
};
const jobs = [job];

// Fixed stage placements and scores make repeat takes reproducible.
function makePeople(): Dossier[] {
  const order = [4, 1, 8, 3, 10, 9, 2, 7, 5, 6];
  const ends = [20, 32, 40, 45, 48, 50];
  return profiles.map((_, i) => {
    const n = order[i] ?? i + 1;
    const profile = profiles[n - 1];
    const id = "profile-" + String(n).padStart(2, "0");
    const column = ends.findIndex(end => i < end);
    const stage = stages[column];
    return {
      ...profile, id, stage, jobId: job.id, role: job.title,
      gender: profile.gender as CandidateGender,
      resumePreview: import.meta.env.VITE_RECORDING_RESUMES ? "/resumes/" + id + ".pdf" : undefined,
      source: "Careers page",
      days: [3, 9, 22, 35].includes(i) ? 8 + i % 5 : 1 + (i * 5) % 6,
      timeToHire: stage === "Hired" ? 16 + 4 * (i % 2) : undefined,
      ats: 72 + column * 3 + n % 11,
      suitability: 70 + column * 4 + n % 9,
    };
  });
}

function Recording() {
  const [people, setPeople] = useState(makePeople);
  const [meetings] = useState(() => makeSampleMeetings(people));
  const [edits, setEdits] = useState<Record<string, Loop>>({});
  const plans = sampleLoops(people);
  plans.items = plans.items.map(loop => edits[loop.candidateId] ?? loop);

  function add(name: string, role: string, city: string, gender: CandidateGender) {
    setPeople(prev => [{
      id: crypto.randomUUID(), name, role, city, gender, stage: "Applied",
      source: "Sourced", experience: "", skills: [], summary: "", days: 0,
    }, ...prev]);
  }

  async function move(id: string, stage: Stage) {
    setPeople(prev => {
      const person = prev.find(p => p.id === id);
      return person ? [
        { ...person, stage, days: 0, timeToHire: undefined },
        ...prev.filter(p => p.id !== id),
      ] : prev;
    });
  }

  return (
    <HiringWorkspace
      preview people={people} jobs={jobs} meetings={meetings} plans={plans}
      onPlan={async loop => {
        const saved = { ...loop, version: loop.version + 1 };
        setEdits(prev => ({ ...prev, [loop.candidateId]: saved }));
        return saved;
      }}
      onAccount={() => window.location.reload()}
      onAdd={add} onMove={move}
      jobsPage={(openApplicant) => (
        <JobDesk jobs={jobs} people={people} onOpenApplicant={openApplicant}
          onAccount={() => toast.info("Job settings are read-only in this preview.")} />
      )}
    />
  );
}

const application = new URLSearchParams(window.location.search).has("previewApplication");
export default function RecordingApp() {
  return (
    <>
      {application ? <JobApplicationForm preview applySlug={job.id} previewJob={job} /> : <Recording />}
      <ToastContainer position="bottom-right" autoClose={2500} />
    </>
  );
}
