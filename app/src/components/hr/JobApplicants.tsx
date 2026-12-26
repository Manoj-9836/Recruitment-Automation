import { useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight, Search, X } from "lucide-react";
import DeskPager from "@/components/common/DeskPager";
import { useCompactDesk, useDeskPage } from "@/hooks/use-desk-page";
import { stages, type Dossier, type Stage } from "@/data/hiringDesk";
import { Portrait } from "./Dossier";

type Filter = "All" | Stage;
type Sort = "Applied" | "ATS match";
const filters: Filter[] = ["All", ...stages, "Archived"];
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

function score(person: Dossier) {
  return person.status === "processing" || person.status === "analysis_failed" ? null : person.ats;
}

function applied(person: Dossier) {
  const date = person.appliedAt ? Date.parse(person.appliedAt) : NaN;
  return Number.isNaN(date) ? null : date;
}

export default function JobApplicants({ people, threshold, onOpen }: {
  people: Dossier[];
  threshold: number;
  onOpen: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState<Filter>("All");
  const [sort, setSort] = useState<Sort>("Applied");
  const [descending, setDescending] = useState(true);
  const compact = useCompactDesk();
  const size = compact ? 5 : 8;
  const search = query.trim().toLowerCase();
  const matches = people.filter(p => !search || [p.name, p.city].some(text => text.toLowerCase().includes(search)));
  const counts = filters.map(label => ({
    label, count: label === "All" ? matches.length : matches.filter(p => p.stage === label).length,
  })).filter(f => f.count || f.label === "All" || f.label === stage);
  const value = sort === "Applied" ? applied : score;
  const visible = matches.filter(p => stage === "All" || p.stage === stage).sort((a, b) => {
    const left = value(a), right = value(b);
    // Unknown dates and unfinished evaluations always come last.
    if (left == null || right == null) return Number(left == null) - Number(right == null);
    return descending ? right - left : left - right;
  });
  const pages = useDeskPage(visible, size);
  const start = pages.page * size;
  function filter(next: Filter) {
    setStage(next);
    pages.setPage(0);
  }
  function changeQuery(text: string) {
    setQuery(text);
    pages.setPage(0);
  }
  function sortButton(label: Sort) {
    const active = sort === label;
    const Icon = !active ? ArrowUpDown : descending ? ArrowDown : ArrowUp;
    return (
      <button
        aria-label={`Sort by ${label}, ${active && descending ? "ascending" : "descending"}`}
        data-current={active}
        onClick={() => {
          setSort(label);
          setDescending(!active || !descending);
          pages.setPage(0);
        }}
      >
        {label} <Icon size={13} />
      </button>
    );
  }

  return (
    <section className="job-applicants" aria-label="Applicants">
      {(!compact || people.length > 0) && (
        <header>
          {!compact && <h2>Applicants <span>{people.length}</span></h2>}
          {people.length > 0 && (
            <div className="job-search">
              <Search size={16} />
              <input type="search" aria-label="Search applicants by name or city"
                placeholder={compact ? "Search" : "Search name or city"}
                value={query} onChange={e => changeQuery(e.target.value)} />
              {query && <button type="button" aria-label="Clear search" onClick={() => changeQuery("")}><X size={15} /></button>}
            </div>
          )}
          {compact && (
            <select aria-label="Filter by stage" value={stage} onChange={e => filter(e.target.value as Filter)}>
              {counts.map(({ label, count }) => (
                <option key={label} value={label}>{label === "All" ? "All stages" : label} ({count})</option>
              ))}
            </select>
          )}
        </header>
      )}
      {people.length > 0 && (
        <>
          {!compact && <div className="job-stages" role="group" aria-label="Filter by stage">
            {counts.map(({ label, count }) => (
              <button key={label} aria-pressed={stage === label} onClick={() => filter(label)}>
                {label}<span>{count}</span>
              </button>
            ))}
          </div>}
          <div className="job-roster-heading job-roster-grid">
            <span>Candidate</span>
            {sortButton("Applied")}
            {sortButton("ATS match")}
            <span>Stage</span>
          </div>
        </>
      )}
      <ul>
        {pages.rows.map(person => {
          const ats = score(person);
          const date = applied(person);
          return (
            <li key={person.id}>
              <button className="job-roster-row job-roster-grid" onClick={() => onOpen(person.id)}>
                <span className="job-person">
                  <Portrait person={person} />
                  <span>
                    <strong>{person.name}</strong>
                    {person.city && <small>{person.city}</small>}
                  </span>
                </span>
                <span className="job-applied">{date == null ? "—" : dateFormat.format(date)}</span>
                <span className="job-score" data-qualified={ats != null && ats >= threshold}>
                  {ats != null ? (
                    <>
                      <b>{ats}%</b>
                      <i aria-hidden="true"><span style={{ width: Math.max(0, Math.min(100, ats)) + "%" }} /></i>
                    </>
                  ) : person.status === "processing" ? "Analyzing" : person.status === "analysis_failed" ? "Unavailable" : "—"}
                </span>
                <span className="job-stage" data-stage={person.stage}>{person.stage}</span>
                <ChevronRight className="job-open" size={15} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
      {visible.length ? (
        <footer>
          <span role="status">{start + 1}–{start + pages.rows.length} of {visible.length}</span>
          <DeskPager {...pages} label="applicants" />
        </footer>
      ) : (
        <div className="job-no-results">
          <p role="status">{people.length ? "No applicants match these filters." : "No applications yet."}</p>
          {(query || stage !== "All") && (
            <button onClick={() => { changeQuery(""); filter("All"); }}>Clear filters</button>
          )}
        </div>
      )}
    </section>
  );
}
