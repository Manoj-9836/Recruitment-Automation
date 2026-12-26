import type { Dossier } from "@/data/hiringDesk";
import CandidatePortrait from "@/components/common/CandidatePortrait";

export function Portrait({ person }: { person: Dossier }) {
  return <CandidatePortrait name={person.name} gender={person.gender} />;
}

export function CandidateSheet({
  person,
  onOpen,
}: {
  person: Dossier;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="candidate-sheet"
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(
          "application/x-hireflow-candidate",
          person.id,
        );
      }}
      onClick={onOpen}
      aria-label={`Open ${person.name}, ${person.role}`}
    >
      <span className="paperclip" aria-hidden="true" />
      <span className="sheet-top">
        <Portrait person={person} />
        <small
          className={
            "source-stamp source-" + person.source.split(" ")[0].toLowerCase()
          }
        >
          {person.source}
        </small>
      </span>
      <strong className="sheet-name" title={person.name}>{person.name}</strong>
      <span className="sheet-role">{person.role}</span>
      {person.summary && (
        <span className="sheet-summary">{person.summary}</span>
      )}
      <span className="sheet-experience">
        <small>Experience</small>
        <b>{person.experience || "Unspecified"}</b>
      </span>
      <span className="sheet-skills">
        {person.skills.slice(0, 2).map((skill, i) => (
          <small key={i}>{skill}</small>
        ))}
      </span>
      <span className="sheet-base">
        <span>
          {person.days === undefined
            ? person.stage
            : person.stage === "Hired"
              ? `Hired ${person.days} d ago`
              : `${person.days} d in ${person.stage}`}
        </span>
        <span>{person.city}</span>
      </span>
    </button>
  );
}
