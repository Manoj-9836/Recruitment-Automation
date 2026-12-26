import { useState } from "react";
import { ArrowUpRight, CalendarDays, Check, Clock3, Mail, MapPin, Pencil, UserCheck } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useConfirmDialog } from "@/hooks/use-confirm-dialog";
import { shortName, type OfferTerms } from "@/hooks/use-recruiter-decisions";
import { defaultOfferCurrency, formatSalary, formatSalaryBand } from "@/lib/offerSalary";
import { offerDate, offerSteps, type OfferEntry } from "@/data/offerRoster";
import { Portrait } from "./Dossier";

export default function OfferFile({ entry, preview, moving, onOpen, onMove, onSave }: {
  entry: OfferEntry;
  preview: boolean;
  moving: boolean;
  onOpen: () => void;
  onMove: (stage: "Hired" | "Archived") => void;
  onSave: (terms: OfferTerms) => Promise<boolean>;
}) {
  const { person, status, terms, job } = entry;
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const { confirm, dialog } = useConfirmDialog();
  const [currency, setCurrency] = useState(defaultOfferCurrency);
  const [salary, setSalary] = useState("");
  const offerCurrency = terms?.currency || defaultOfferCurrency;
  const amount = terms?.salary;
  const active = status !== "Accepted";
  const busy = moving || saving;
  const step = offerSteps.indexOf(status);
  const band = job && formatSalaryBand(job);
  const base: OfferTerms = {
    kind: "offer",
    candidateId: person.id,
    author: "",
    status: "Draft",
    salary: null,
    startDate: null,
    ...terms,
    updated: new Date().toISOString(),
    currency: offerCurrency,
  };

  async function setTerms(next: OfferTerms) {
    setSaving(true);
    const saved = await onSave(next);
    setSaving(false);
    if (saved) setEditing(false);
  }

  async function decline() {
    const confirmed = await confirm({
      title: "Record a declined offer?",
      description: `This moves ${person.name} to Archived.` +
        (preview ? "" : " A decision email will be scheduled."),
      confirmLabel: "Record decline",
      tone: "danger",
    });
    if (confirmed) onMove("Archived");
  }

  return (
    <aside className="offer-sheet offer-file" aria-label="Offer file">
      <header>
        <h2>Offer file</h2>
        <button className="offer-link" onClick={onOpen}>Open dossier <ArrowUpRight size={15} /></button>
      </header>
      <div className="offer-profile">
        <Portrait person={person} />
        <div>
          <h3>{person.name}</h3>
          <p>{person.role}{person.source && <> · {person.source}</>}</p>
        </div>
      </div>
      <ol className="offer-steps" aria-label="Offer progress">
        {offerSteps.map((label, i) => (
          <li key={label} aria-current={i === step ? "step" : undefined}
            className={i <= step ? "is-reached" : undefined}>
            <span>{(i < step || !active) && <Check size={12} strokeWidth={3} />}</span>
            {label}
          </li>
        ))}
      </ol>
      <section className="offer-salary">
        <header>
          <h3>Base salary</h3>
          {active && (
            <button className="offer-link" disabled={busy} onClick={() => {
              setCurrency(offerCurrency);
              setSalary(String(amount ?? ""));
              setEditing(true);
            }}>
              <Pencil size={13} /> Edit terms
            </button>
          )}
        </header>
        {amount == null
          ? <strong className="offer-unset">Not set</strong>
          : <strong>{formatSalary(amount, offerCurrency)}</strong>}
        <SalaryBand job={job} amount={amount} currency={offerCurrency} />
      </section>
      <dl className="offer-facts">
        <dt><CalendarDays />Start date</dt><dd>{offerDate(terms?.startDate)}</dd>
        <dt><MapPin />Location</dt><dd>{person.city || job?.location || "Not set"}</dd>
        <dt><UserCheck />{terms?.approvedBy ? "Approved by" : "Approval"}</dt>
        <dd>{terms?.approvedBy ? shortName(terms.approvedBy) : step === 0 ? "Pending" : "Not recorded"}</dd>
        <dt><Clock3 />Last updated</dt><dd>{terms ? offerDate(terms.updated) : "—"}</dd>
      </dl>
      {active && (
        <footer className="offer-actions">
          {status !== "Sent" && (
            <button className="ink-button" disabled={busy}
              onClick={() => void setTerms({ ...base, status: status === "Draft" ? "Approved" : "Sent" })}>
              {status === "Draft" ? "Approve offer" : "Record as sent"}
            </button>
          )}
          <p id="accept-note">
            {!preview && <Mail size={15} />}
            {preview
              ? "Acceptance moves this candidate to Hired. Preview emails are off."
              : "Recording acceptance moves this candidate to Hired and sends a congratulations email."}
          </p>
          <div>
            <button className={status === "Sent" ? "ink-button" : "paper-button"} disabled={busy}
              aria-describedby="accept-note" onClick={() => onMove("Hired")}>
              <Check size={16} /> Record acceptance
            </button>
            <button className="paper-button offer-decline" disabled={busy} onClick={() => void decline()}>
              Declined
            </button>
          </div>
        </footer>
      )}
      {dialog}
      <Dialog open={editing && active} onOpenChange={setEditing}>
        <DialogContent className="file-dialog">
          <DialogTitle>Offer terms</DialogTitle>
          <DialogDescription>{person.name} · {person.role}</DialogDescription>
          <form className="desk-form" onSubmit={async (e) => {
            e.preventDefault();
            const values = new FormData(e.currentTarget);
            await setTerms({
              ...base, status: "Draft", approvedBy: null, currency,
              salary: salary === "" ? null : Number(salary),
              startDate: String(values.get("starts") || "") || null,
            });
          }}>
            <div className="offer-pay">
              <label className="field-label">
                Base salary
                <input name="salary" type="number" inputMode="numeric" aria-describedby="salary-preview"
                  min="0" max="10000000000" step="1" value={salary}
                  onChange={(e) => setSalary(e.target.value)} />
              </label>
              <label className="field-label">
                Currency
                <input required pattern="[A-Z]{3}" maxLength={3} value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
              </label>
              <output id="salary-preview">
                {salary && /^[A-Z]{3}$/.test(currency)
                  ? formatSalary(Number(salary), currency)
                  : "Enter the full annual amount."}
              </output>
            </div>
            {band && <p>Salary band · {band}</p>}
            <label className="field-label">
              Start date
              <input type="date" name="starts" defaultValue={terms?.startDate ?? ""} />
            </label>
            {status !== "Draft" && <p>Saving changes returns this offer to Draft for a new approval.</p>}
            <button className="ink-button" disabled={busy}>{saving ? "Saving…" : "Save draft"}</button>
          </form>
        </DialogContent>
      </Dialog>
    </aside>
  );
}

function SalaryBand({job, amount, currency}: {
  job: OfferEntry["job"];
  amount?: number | null;
  currency: string;
}) {
  const band = job && formatSalaryBand(job);
  if (!band || job?.salaryMin == null || job.salaryMax == null) {
    return <p>No salary band set for this job</p>;
  }
  const min = job.salaryMin;
  const max = job.salaryMax;
  const comparable = amount != null && currency === (job.salaryCurrency || defaultOfferCurrency);
  const position = comparable && max > min ? Math.max(0, Math.min(100, 100 * (amount - min) / (max - min))) : null;
  return (
    <>
      {position != null && (
        <div className="offer-band" aria-hidden="true">
          <i style={{ width: position + "%" }} />
        </div>
      )}
      <p>Salary band <b>{band}</b></p>
      {comparable && (amount < min || amount > max) && (
        <small>{formatSalary(Math.abs(amount < min ? min - amount : amount - max), currency)}
          {amount < min ? " below" : " above"} the salary band</small>
      )}
    </>
  );
}
