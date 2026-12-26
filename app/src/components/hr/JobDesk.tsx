import { useState } from "react";
import axios from "axios";
import { toast } from "react-toastify";
import { createJob, updateJob, deleteJob } from "@/lib/api";
import { useConfirmDialog } from "@/hooks/use-confirm-dialog";
import type { JobPosting } from "@/types/recruitment";
import type { Dossier } from "@/data/hiringDesk";
import JobsWorkspace from "./JobsWorkspace";
import JobDetailsPage from "./JobDetailsPage";
import CreateJobFlow from "./CreateJobFlow";

export default function JobDesk({
  jobs,
  people,
  onOpenApplicant,
  onChange,
  onCandidatesArchived,
  onAccount,
}: {
  jobs: JobPosting[];
  people: Dossier[];
  onOpenApplicant: (id: string) => void;
  onChange?: React.Dispatch<React.SetStateAction<JobPosting[]>>;
  onCandidatesArchived?: (candidateIds: string[]) => void;
  onAccount?: () => void;
}) {
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [selected, setSelected] = useState("");
  const [editor, setEditor] = useState<
    { mode: "new" } | { mode: "edit" | "clone"; job: JobPosting } | null
  >(null);
  const editing = editor?.mode === "edit" ? editor.job : null;
  const source = editor?.mode === "clone" ? editor.job : undefined;
  const [section, setSection] = useState<"recruiters">();
  const job = jobs.find((j) => j.id === selected);
  const edit = (value: JobPosting | "new", start?: "recruiters") => {
    if (!onChange) return onAccount?.();
    setSection(start);
    setEditor(value === "new" ? { mode: "new" } : { mode: "edit", job: value });
  };
  const clone = (job: JobPosting) => {
    if (!onChange) return onAccount?.();
    setSection(undefined);
    setEditor({ mode: "clone", job });
  };
  async function save(data: Partial<JobPosting>, pdf?: File) {
    if (!onChange) return;
    try {
      const values = {
        ...data,
        title: data.title?.trim() || "Untitled role",
        requiredAts: data.requiredAts ?? 80,
      };
      if (editing) {
        const updated = await updateJob({
          ...editing,
          ...values,
          jobId: editing.id,
          jdFile: pdf,
          isActive: values.isActive ?? editing.isActive ?? true,
        });
        onChange((prev) =>
          prev.map((j) => (j.id === updated.id ? updated : j)),
        );
        setSelected(updated.id);
        if (updated.archivedCandidateIds?.length) {
          onCandidatesArchived?.(updated.archivedCandidateIds);
        }
      } else {
        if (!pdf && !source) throw new Error("A PDF job description is required.");
        const created = await createJob({ ...values, jdFile: pdf, cloneFromJobId: source?.id });
        onChange((prev) => [created, ...prev]);
        setSelected(created.id);
      }
      setEditor(null);
      toast.success(source ? "Cloned job published." : "Job saved.");
    } catch (error) {
      toast.error(
        axios.isAxiosError(error) &&
          typeof error.response?.data?.detail === "string"
          ? error.response.data.detail
          : "Could not save the job. Check the details and try again.",
      );
    }
  }
  async function remove(target: JobPosting | undefined = job) {
    if (!target || !onChange) return;
    const confirmed = await confirm({
      title: "Delete this job?",
      description: `Delete "${target.title}" and its application link? Its candidates will move to Archived, not be deleted.`,
      confirmLabel: "Delete job",
      tone: "danger",
    });
    if (!confirmed) return;
    try {
      const archivedCandidateIds = await deleteJob(target.id);
      onChange((prev) => prev.filter((j) => j.id !== target.id));
      if (archivedCandidateIds.length) {
        onCandidatesArchived?.(archivedCandidateIds);
      }
      if (selected === target.id) setSelected("");
      toast.success("Job deleted. Its candidates are now archived.");
    } catch {
      toast.error("Could not delete the job.");
    }
  }
  return (
    <>
      {confirmDialog}
      <div hidden={Boolean(editor || job)}>
        <JobsWorkspace
          jobs={jobs}
          people={people}
          preview={!onChange}
          onCreateJob={() => edit("new")}
          onEditJob={edit}
          onCloneJob={onChange ? clone : undefined}
          onJobSelect={j => setSelected(j.id)}
          onDeleteJob={onChange ? target => void remove(target) : undefined}
        />
      </div>
      {editor ? (
        <CreateJobFlow
          initialSection={section}
          editingJob={editing}
          cloneSource={source}
          onSave={save}
          onUpdate={save}
          onCancel={() => setEditor(null)}
        />
      ) : job && (
        <div className="jobs-details">
          <JobDetailsPage
            key={job.id}
            job={job}
            applicants={people.filter(
              p => p.jobId === job.id || (!onChange && p.role === job.title),
            )}
            live={Boolean(onChange)}
            onBack={() => setSelected("")}
            onOpenApplicant={onOpenApplicant}
            onEdit={(step) => edit(job, step)}
            onClone={onChange ? () => clone(job) : undefined}
            onDelete={onChange ? () => void remove(job) : undefined}
          />
        </div>
      )}
    </>
  );
}
