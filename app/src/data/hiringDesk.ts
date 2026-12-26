import type {
  CandidateGender,
  InterviewMeeting,
  JobPosting,
  ResumeCandidate,
} from "@/types/recruitment";

export const stages = [
  "Applied",
  "Screen",
  "Interview",
  "Onsite",
  "Offer",
  "Hired",
] as const;
export type Stage = (typeof stages)[number] | "Archived";
export type DeskView =
  "Pipeline" | "Debrief" | "Interviews" | "Offers" | "Jobs";

export interface Dossier {
  resumePreview?: string;
  jobId?: string | null;
  id: string;
  name: string;
  role: string;
  stage: Stage;
  city: string;
  source: string;
  summary: string;
  experience: string;
  skills: string[];
  education?: string[];
  status?: ResumeCandidate["status"];
  gender?: CandidateGender | null;
  appliedAt?: string | null;
  days?: number;
  timeToHire?: number;
  ats?: number;
  suitability?: number;
}

export function toDossier(person: ResumeCandidate): Dossier {
  // Earlier application forms recorded the selected option in the summary.
  const oldGender = person.professionalSummary
    ?.match(/^Gender: (male|female|other)$/im)?.[1]
    ?.toLowerCase() as CandidateGender | undefined;
  const fallbackStage = {
    processing: "Applied",
    pending: "Applied",
    analysis_failed: "Applied",
    selected: "Interview",
    interview_completed: "Onsite",
    rejected: "Archived",
  } as const;
  return {
    id: person.id,
    jobId: person.jobId,
    name: person.candidateName,
    role: person.jobRole,
    stage: person.pipelineStage ?? fallbackStage[person.status],
    appliedAt: person.appliedAt,
    days: person.stageEnteredAt ? Math.max(0,Math.floor((Date.now()-Date.parse(person.stageEnteredAt))/86400000)) : undefined,
    timeToHire: person.pipelineStage==="Hired" && person.appliedAt && person.stageEnteredAt ? Math.max(0,Math.round((Date.parse(person.stageEnteredAt)-Date.parse(person.appliedAt))/86400000)) : undefined,
    city: person.location || "",
    source: "Application",
    summary: (person.professionalSummary || "")
      .split(/\r?\n/)
      .filter((line) => !/^(Gender|DOB): /i.test(line))
      .join("\n"),
    experience: person.experience,
    skills: person.badges?.length
      ? person.badges
      : person.extractedSkills,
    education: person.education ?? [],
    status: person.status,
    gender: person.gender ?? oldGender,
    ats: person.atsScore,
    suitability: person.suitability,
  };
}

const roleProfiles = [
  [
    "Senior Backend Engineer",
    "Platform",
    "Backend engineer",
    "System design",
    "Code quality",
  ],
  ["Product Designer", "Design", "Product design", "Craft", "Product sense"],
  [
    "Account Executive",
    "Sales",
    "Sales development",
    "Discovery",
    "Negotiation",
  ],
  ["Data Analyst", "Data", "Data analytics", "SQL", "Statistics"],
  ["Mobile Engineer", "Product", "Mobile engineering", "iOS", "Architecture"],
  [
    "Customer Success Lead",
    "Customers",
    "Customer success",
    "Strategy",
    "Retention",
  ],
  [
    "Security Engineer",
    "Security",
    "Application security",
    "Code quality",
    "Ownership",
  ],
  ["People Partner", "People", "Talent partner", "Judgment", "Coaching"],
];

export const sampleJobs: JobPosting[] = roleProfiles.map(
  ([title, department], i) => ({
    id: `sample-job-${i}`,
    title,
    department,
    location: ["Madrid", "Lisbon", "Berlin"][i % 3],
    workType: "Full-time",
    requiredAts: 75,
    jdFileName: "",
    isActive: true,
    salaryCurrency: "INR",
    salaryMin: 650000 + i * 25000,
    salaryMax: 1040000 + i * 30000,
  }),
);

const coverNames = [
  "Yara Baskerin",
  "Oren Rostavel",
  "Jana Rostavel",
  "Ilsa Morvaine",
  "Odette Delmarre",
  "Quinn Vardane",
];
const firstNames = [
  "Pavel",
  "Femi",
  "Lena",
  "Tess",
  "Mateo",
  "Amara",
  "Noor",
  "Jun",
  "Saskia",
  "Ada",
  "Lotte",
  "Miran",
  "Oscar",
  "Inez",
  "Evan",
  "Imani",
  "Remy",
];
const lastNames = [
  "Arvelle",
  "Caldry",
  "Lindvarre",
  "Ferravin",
  "Quillane",
  "Kestrow",
  "Ellery",
  "Ostavik",
  "Thorne",
  "Brenwick",
  "Wenmoor",
  "Stellan",
  "Veldric",
  "Maridel",
  "Lennox",
  "Ormond",
  "Kade",
];
const counts = [66, 26, 19, 9, 4, 1];
const covers = [6, 7, 6, 1, 0, 2];

export function makeSamplePeople(): Dossier[] {
  let serial = 0;
  return stages.flatMap((stage, column) =>
    Array.from({ length: counts[column] }, (_, row) => {
      const n = serial++;
      const role =
        roleProfiles[
          row === 0 ? covers[column] : (n + column * 3) % roleProfiles.length
        ];
      const first = n % firstNames.length;
      const surname =
        (first + Math.floor(n / firstNames.length)) % lastNames.length;
      return {
        id: `sample-${n}`,
        name:
          row === 0
            ? coverNames[column]
            : firstNames[first] + " " + lastNames[surname],
        role: role[0],
        summary: role[2],
        skills: role.slice(3),
        stage,
        source: [
          "Sourced",
          "Careers page",
          "Careers page",
          "Referral",
          "Careers page",
          "Sourced",
        ][column],
        city: ["Madrid", "Lisbon", "Amsterdam", "Berlin", "Madrid", "Lisbon"][
          (column + row) % 6
        ],
        gender:
          row === 0
            ? (["female", "male", "female", "male", "female", "male"] as const)[
                column
              ]
            : n % 2
              ? "male"
              : "female",
        days:
          stage === "Hired"
            ? 31
            : row > 0 && row <= [7, 3, 0, 1, 0, 0][column]
              ? 17 - row
              : row % 6,
        timeToHire: stage === "Hired" ? 20 : undefined,
        experience: 3 + (n % 9) + " years",
        ats: 74 + (n % 25),
        suitability: 78 + (n % 21),
      };
    }),
  );
}

export function mondayOf(date: Date) {
  const monday = new Date(date);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  monday.setHours(0, 0, 0, 0);
  return monday;
}

export function makeSampleMeetings(people: Dossier[]): InterviewMeeting[] {
  return people
    .filter((p) => p.stage === "Interview" || p.stage === "Onsite")
    .slice(0, 13)
    .map((p, i) => {
      const start = mondayOf(new Date());
      start.setDate(start.getDate() + (i % 5));
      start.setHours(9 + ((i * 2) % 8), i % 2 ? 30 : 0);
      return {
        id: "slot-" + p.id,
        candidateId: p.id,
        candidateName: p.name,
        jobRole: p.role,
        candidateEmail: "",
        title: ["Portfolio review", "Technical interview", "Team interview"][
          i % 3
        ],
        startAt: start.toISOString(),
        endAt: new Date(start.getTime() + 3600000).toISOString(),
        interviewType: i % 2 ? "hr" : "tr",
        meetingStatus: "scheduled",
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        zoomMeetingId: null,
        zoomJoinUrl: null,
        googleEventId: null,
      };
    });
}

export type PipelineList = Stage | "Review queue";

// The board and an open dossier list must use the same live roster and filters.
export function pipelineRoster(people: Dossier[], role: string, search: string, preview: boolean) {
  const active = people.filter(p => p.stage !== "Archived" && (!role || p.role === role) && matchesSearch(p, search));
  const archived = people.filter(p => p.stage === "Archived");
  const overdue = active.some(p => p.stage !== "Hired" && (p.days ?? 0) > 7);
  const waiting = active.filter(p => p.stage !== "Hired" && (overdue || preview
    ? (p.days ?? 0) > 7
    : p.stage === "Screen" || p.stage === "Applied"))
    .sort((a, b) => (b.days ?? 0) - (a.days ?? 0));
  function rows(title: PipelineList) {
    if (title === "Archived") return archived;
    if (title === "Review queue") return waiting;
    const stack = active.filter(p => p.stage === title);
    // Only the first application is visible on the collapsed stack.
    if (title === "Applied") {
      stack.sort((a, b) => (Date.parse(b.appliedAt ?? "") || 0) - (Date.parse(a.appliedAt ?? "") || 0));
    }
    return stack;
  }
  return { active, archived, overdue, waiting, rows };
}

export function matchesSearch(p: Dossier, query: string) {
  return [p.name, p.role, p.city].some((value) =>
    value.toLowerCase().includes(query.trim().toLowerCase()),
  );
}
