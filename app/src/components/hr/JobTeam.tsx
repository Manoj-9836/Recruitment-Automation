import { useEffect, useState } from "react";
import { MailCheck, MailWarning, Clock3 } from "lucide-react";
import { roleDelivery, type Delivery } from "@/lib/api";
import type { JobPosting } from "@/types/recruitment";

export default function JobTeam({ job, live, onManage }: {
  job: JobPosting;
  live: boolean;
  onManage: () => void;
}) {
  const team = job.assignments ?? [];
  const [rows, setRows] = useState<Delivery[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!live || !team.length) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const data = await roleDelivery(job.id);
        if (!active) return;
        setRows(data);
        setError("");
        if (data.some(row => row.status === "pending")) timer = setTimeout(load, 3000);
      } catch {
        if (active) setError("Could not load delivery status.");
      }
    }
    void load();
    return () => { active = false; clearTimeout(timer); };
  }, [job.id, live, team.length, refresh]);

  async function retry() {
    setBusy(true);
    try {
      setRows(await roleDelivery(job.id, true));
      setError("");
      setRefresh(n => n + 1);
    } catch {
      setError("Could not retry notifications.");
    } finally {
      setBusy(false);
    }
  }

  const deliveries = new Map(rows.map(row => [row.email.toLowerCase(), row.status]));
  return (
    <section className="job-team">
      <header>
        <h2>Hiring team</h2>
        {live && <button onClick={onManage} aria-label="Manage recruiters">{team.length ? "Manage" : "Add recruiters"}</button>}
      </header>
      {team.length ? (
        <ul>
          {team.map(person => {
            const status = deliveries.get(person.email.toLowerCase());
            const Icon = status === "sent" ? MailCheck : status === "pending" ? Clock3 : MailWarning;
            return (
              <li key={person.email + person.type} data-role={person.type}>
                <span className="team-initials" aria-hidden="true">
                  {person.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase()}
                </span>
                <div>
                  <b>{person.name}</b>
                  <span title={person.type === "TR" ? "Technical interview" : "HR interview"}>{person.type}</span>
                  <a href={"mailto:" + person.email}>{person.email}</a>
                </div>
                {status && (
                  <span className="job-delivery" data-status={status} title={"Role notification " + status}>
                    <Icon size={16} aria-hidden="true" />
                    <span className={status === "sent" ? "sr-only" : ""}>
                      <span className="sr-only">Role notification </span>{status}
                    </span>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      ) : <p>No recruiters assigned.</p>}
      {error && (
        <p role="alert">{error} <button onClick={() => setRefresh(n => n + 1)}>Refresh</button></p>
      )}
      {rows.some(row => row.status !== "sent") && (
        <button className="paper-button" disabled={busy} onClick={retry}>
          {busy ? "Sending…" : "Retry outstanding notifications"}
        </button>
      )}
    </section>
  );
}
