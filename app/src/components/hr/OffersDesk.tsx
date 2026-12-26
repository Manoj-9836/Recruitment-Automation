import { useState } from "react";
import { ArrowRight, ChevronDown, ChevronRight, FileText, Search } from "lucide-react";
import DeskPager from "@/components/common/DeskPager";
import { useCompactDesk } from "@/hooks/use-desk-page";
import { useRecruiterDecisions } from "@/hooks/use-recruiter-decisions";
import { formatSalary } from "@/lib/offerSalary";
import { matchesSearch, type Dossier, type Stage } from "@/data/hiringDesk";
import { offerDate, offerRoster, offerSteps, type OfferStatus, type OfferEntry } from "@/data/offerRoster";
import type { JobPosting } from "@/types/recruitment";
import { Portrait } from "./Dossier";
import OfferFile from "./OfferFile";
import "./offers.css";

const filters = ["All", ...offerSteps] as const;

export default function OffersDesk({
  people, jobs, query, onClearSearch, onPipeline, onSelectOffer, onMove, onOpen, preview, moving,
}: {
  people: Dossier[];
  jobs: JobPosting[];
  query: string;
  onClearSearch: () => void;
  onPipeline: () => void;
  onSelectOffer: () => void;
  onMove: (p: Dossier, s: Stage) => void;
  onOpen: (p: Dossier) => void;
  preview: boolean;
  moving: boolean;
}) {
  const records = useRecruiterDecisions(preview);
  const [selected, setSelected] = useState("");
  const [status, setStatus] = useState<OfferStatus | "All">("All");
  const [department, setDepartment] = useState("");
  const { entries, vacancies } = offerRoster(people, jobs, records.items);
  const departments = [...new Set(entries.map((row) => row.department))].sort();
  const matches = entries.filter((row) =>
    (!department || row.department === department) && matchesSearch(row.person, query)
  );
  const results = matches.filter((row) => status === "All" || row.status === status);
  const index = Math.max(0, results.findIndex((row) => row.person.id === selected));
  const entry = results[index];
  const size = useCompactDesk() ? 5 : 6;
  const page = Math.floor(index / size);
  const start = page * size;

  function clearFilters() {
    setStatus("All");
    setDepartment("");
    setSelected("");
    onClearSearch();
  }

  function openOffer(id: string) {
    setSelected(id);
    onSelectOffer();
    window.scrollTo(0, 0);
  }

  function keepInView() {
    setSelected(entry.person.id);
    setStatus("All");
  }

  if (records.loading || records.error) {
    return (
      <div className="offer-workspace">
        <section className="offer-sheet offer-empty" role="status">
          {records.loading ? "Loading offers…" : (
            <>
              <h2>Couldn’t load offer details</h2>
              <button className="paper-button" onClick={records.reload}>Try again</button>
            </>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="offer-workspace">
      <div className="offer-main">
        <section className="offer-sheet offer-register" aria-label="Candidate offers">
          {entries.length > 0 && (
            <header>
              <nav className="offer-filters" aria-label="Filter offers by status">
                {filters.map((filter) => (
                  <button
                    key={filter}
                    aria-pressed={status === filter}
                    onClick={() => { setSelected(""); setStatus(filter); }}
                  >
                    {filter}
                    <span>{filter === "All" ? matches.length : matches.filter((row) => row.status === filter).length}</span>
                  </button>
                ))}
              </nav>
              {(departments.length > 1 || department) && (
                <label className="offer-department">
                  <select
                    aria-label="Filter by department"
                    value={department}
                    onChange={(e) => { setSelected(""); setDepartment(e.target.value); }}
                  >
                    <option value="">All departments</option>
                    {departments.map((name) => <option key={name}>{name}</option>)}
                  </select>
                  <ChevronDown size={14} />
                </label>
              )}
            </header>
          )}
          {entry ? (
            <>
              <div className="offer-columns" aria-hidden="true">
                <span>Candidate</span><span>Base salary</span><span>Start date</span><span>Status</span>
              </div>
              {results.slice(start, start + size).map(({ person, terms, status }) => (
                <button
                  className="offer-row"
                  key={person.id}
                  aria-pressed={person.id === entry.person.id}
                  onClick={() => openOffer(person.id)}
                >
                  <span className="offer-person">
                    <Portrait person={person} />
                    <span><b>{person.name}</b><small title={person.role}>{person.role}</small></span>
                  </span>
                  <span className="offer-amount" data-missing={terms?.salary == null}>
                    {terms?.salary == null ? "Not set" : formatSalary(terms.salary, terms.currency)}
                  </span>
                  <span className="offer-date">{offerDate(terms?.startDate)}</span>
                  <span className="offer-status" data-status={status}>{status}</span>
                  <ChevronRight size={16} />
                </button>
              ))}
              <footer>
                <span aria-live="polite">{start + 1}–{Math.min(start + size, results.length)} of {results.length}</span>
                <DeskPager label="offers" page={page} count={Math.ceil(results.length / size)}
                  setPage={(n) => setSelected(results[n * size].person.id)}
                />
              </footer>
            </>
          ) : (
            <div className="offer-empty" role="status">
              {entries.length ? (
                <>
                  <Search size={24} />
                  <h2>No matching offers</h2>
                  <button className="paper-button" onClick={clearFilters}>Clear filters</button>
                </>
              ) : (
                <>
                  <FileText size={26} />
                  <h2>No offers yet</h2>
                  <p>Move a candidate to Offer in the pipeline to start a draft.</p>
                  <button className="ink-button" onClick={onPipeline}>View pipeline <ArrowRight size={15} /></button>
                </>
              )}
            </div>
          )}
        </section>
        <HiringPlan entries={entries} vacancies={vacancies}
          onSelect={(id) => { clearFilters(); openOffer(id); }}
        />
      </div>
      {entry && (
        <OfferFile key={entry.person.id} entry={entry}
          preview={preview} moving={moving} onOpen={() => onOpen(entry.person)}
          onSave={(terms) => {
            // Pin the file before saving, so a late response can't override a newer selection.
            if (terms.status !== entry.status) keepInView();
            return records.save(terms);
          }}
          onMove={(stage) => {
            if (stage === "Hired") keepInView();
            onMove(entry.person, stage);
          }}
        />
      )}
    </div>
  );
}

function HiringPlan({ entries, vacancies, onSelect }: {
  entries: OfferEntry[];
  vacancies: JobPosting[];
  onSelect: (id: string) => void;
}) {
  const total = entries.length + vacancies.length;
  if (!total) return null;
  const hired = entries.filter((row) => row.status === "Accepted").length;
  const groups = [...new Set([
    ...entries.map((row) => row.department),
    ...vacancies.map((job) => job.department || job.title),
  ])].sort();

  return (
    <section className="offer-sheet offer-plan">
      <details open={entries.length < 3}>
        <summary>
          <span className="offer-plan-title">Hiring plan</span>
          <span className="offer-plan-count"><b>{hired}</b> of {total} {total === 1 ? "seat" : "seats"} filled</span>
          <span className="offer-plan-toggle">By department <ChevronDown size={15} /></span>
        </summary>
        <div className="offer-groups">
          {groups.map((group) => {
            const roster = entries.filter((row) => row.department === group);
            const open = vacancies.filter((job) => (job.department || job.title) === group);
            return (
              <section key={group}>
                <h3>{group} <small>{roster.filter((row) => row.status === "Accepted").length} / {roster.length + open.length} filled</small></h3>
                {roster.map(({person, status}) => (
                  <button key={person.id} onClick={() => onSelect(person.id)}>
                    {person.name}<span className="offer-status" data-status={status}>{status}</span>
                    <ChevronRight size={14} />
                  </button>
                ))}
                {open.map((job) => (
                  <p key={job.id}>{job.title}<span className="offer-status">Open</span></p>
                ))}
              </section>
            );
          })}
        </div>
      </details>
      <div className="offer-distribution" aria-hidden="true">
        {hired > 0 && <i className="plan-hired" style={{ flex: hired }} />}
        {entries.length > hired && <i className="plan-progress" style={{ flex: entries.length - hired }} />}
        {vacancies.length > 0 && <i className="plan-vacant" style={{ flex: vacancies.length }} />}
      </div>
      <div className="offer-legend">
        <span><i /> <b>{hired}</b> Hired</span>
        <span><i /> <b>{entries.length - hired}</b> In progress</span>
        <span><i /> <b>{vacancies.length}</b> Open</span>
      </div>
    </section>
  );
}
