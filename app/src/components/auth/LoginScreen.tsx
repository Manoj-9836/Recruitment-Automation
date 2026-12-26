import { useState } from "react";
import { Loader2 } from "lucide-react";
import { sampleLoops, type Loop } from "@/data/interviewLoops";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import HiringWorkspace from "@/components/hr/HiringWorkspace";
import JobDesk from "@/components/hr/JobDesk";
import { DeskMark } from "@/components/layout/DeskShell";
import type { CandidateGender } from "@/types/recruitment";
import {
  makeSampleMeetings,
  makeSamplePeople,
  sampleJobs,
  type Stage,
} from "@/data/hiringDesk";

interface Props {
  username: string;
  password: string;
  loginError: string;
  isLoading?: boolean;
  setUsername: (value: string) => void;
  setPassword: (value: string) => void;
  onLogin: (role: "hr" | "candidate") => void;
}
export default function LoginScreen({
  username,
  password,
  loginError,
  isLoading,
  setUsername,
  setPassword,
  onLogin,
}: Props) {
  const [people, setPeople] = useState(makeSamplePeople);
  const [meetings] = useState(() => makeSampleMeetings(people));
  const [edits,setEdits] = useState<Record<string,Loop>>({});
  const plans=sampleLoops(people);
  plans.items=plans.items.map(l=>edits[l.candidateId]??l);
  const [open, setOpen] = useState(true);
  const [role, setRole] = useState<"hr" | "candidate">(()=>new URLSearchParams(window.location.search).get("audience")==="candidate"?"candidate":"hr");
  function add(
    name: string,
    job: string,
    city: string,
    gender: CandidateGender,
  ) {
    setPeople((prev) => [
      {
        id: crypto.randomUUID(),
        name,
        role: job,
        city,
        gender,
        stage: "Applied",
        source: "Sourced",
        experience: "",
        skills: [],
        summary: "",
        days: 0,
      },
      ...prev,
    ]);
  }
  async function move(id: string, stage: Stage) {
    setPeople((prev) => {
      const p = prev.find((p) => p.id === id);
      return p
        ? [
            { ...p, stage, days: 0, timeToHire: undefined },
            ...prev.filter((v) => v.id !== id),
          ]
        : prev;
    });
  }
  return (
    <>
      <div className="login-preview" aria-hidden="true" inert>
        <HiringWorkspace
          preview
          people={people}
          jobs={sampleJobs}
          meetings={meetings}
          plans={plans}
          onPlan={async loop=>{
            const saved={...loop,version:loop.version+1};
            setEdits(prev=>({...prev,[loop.candidateId]:saved}));
            return saved;
          }}
          onAccount={() => setOpen(true)}
          onAdd={add}
          onMove={move}
          jobsPage={(openApplicant) => (
            <JobDesk
              onOpenApplicant={openApplicant}
              jobs={sampleJobs}
              people={people}
              onAccount={() => setOpen(true)}
            />
          )}
        />
      </div>
      <Dialog open={open} onOpenChange={() => setOpen(true)}>
        <DialogContent className="file-dialog login-dialog" showCloseButton={false}>
          <div className="login-brand">
            <DeskMark /> HireFlow
          </div>
          <DialogTitle>Workspace sign in</DialogTitle>
          <DialogDescription>
            {role === "hr"
              ? "Open your team’s recruiting workspace."
              : "Access your interviews, assessments and results."}
          </DialogDescription>
          <div className="login-tabs">
            {(["hr", "candidate"] as const).map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={role === r}
                disabled={isLoading}
                onClick={() => {
                  setRole(r);
                  setPassword("");
                }}
              >
                {r === "hr" ? "Recruiter" : "Candidate"}
              </button>
            ))}
          </div>
          <form
            className="desk-form"
            onSubmit={(e) => {
              e.preventDefault();
              onLogin(role);
            }}
          >
            <label className="field-label">
              Email address
              <input
                type="email"
                autoComplete="username"
                name="email"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </label>
            <label className="field-label">
              Password
              <input
                type="password"
                autoComplete="current-password"
                name="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            {role === "candidate" && (
              <p className="form-hint">
                Use the email address and password for your candidate account.
              </p>
            )}
            {loginError && (
              <p className="form-error" role="alert">
                {loginError}
              </p>
            )}
            <button className="ink-button" type="submit" disabled={isLoading}>
              {isLoading && <Loader2 size={16} className="animate-spin" />}
              {isLoading ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
