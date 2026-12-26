import type { Dossier } from "./hiringDesk";
import type { Decision, OfferTerms } from "../hooks/use-recruiter-decisions";
import type { JobPosting } from "../types/recruitment";

export const offerSteps = ["Draft", "Approved", "Sent", "Accepted"] as const;
export type OfferStatus = (typeof offerSteps)[number];
export type OfferEntry = {
  person: Dossier;
  job?: JobPosting;
  terms?: OfferTerms;
  status: OfferStatus;
  department: string;
};

export function offerRoster(people: Dossier[], jobs: JobPosting[], decisions: Decision[]) {
  const terms = new Map<string, OfferTerms>();
  for (const item of decisions) {
    if (item.kind === "offer") terms.set(item.candidateId, item);
  }
  const entries: OfferEntry[] = [];
  const occupied = new Set<string>();
  for (const person of people) {
    if (person.stage !== "Offer" && person.stage !== "Hired") continue;
    const job = jobs.find((j) => person.jobId ? j.id === person.jobId : j.title === person.role);
    if (job) occupied.add(job.id);
    const offer = terms.get(person.id);
    entries.push({
      person, job, terms: offer,
      status: person.stage === "Hired" ? "Accepted" : offer?.status ?? "Draft",
      department: job?.department || person.role,
    });
  }
  // Keep open offers first, preserving the pipeline order within each group.
  entries.sort((a, b) => Number(a.status === "Accepted") - Number(b.status === "Accepted"));
  const vacancies = jobs.filter((job) => job.isActive !== false && !occupied.has(job.id));
  return { entries, vacancies };
}

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric",
});

export function offerDate(value?: string | null) {
  if (!value) return "Not set";
  // A start date is a calendar day. Only timestamps should change with the time zone.
  const date = new Date(value.length === 10 ? value + "T00:00:00" : value);
  return Number.isNaN(date.getTime()) ? "Not set" : dateFormat.format(date);
}
