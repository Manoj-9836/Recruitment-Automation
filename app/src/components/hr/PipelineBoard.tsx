import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { useCompactDesk, useDeskPage } from "@/hooks/use-desk-page";
import DeskPager from "@/components/common/DeskPager";
import { Archive, Files, X } from "lucide-react";
import { stages, pipelineRoster, type Dossier, type PipelineList, type Stage } from "@/data/hiringDesk";
import { CandidateSheet, Portrait } from "./Dossier";

interface Props {
  people: Dossier[];
  roles: string[];
  search: string;
  preview: boolean;
  onOpen: (p: Dossier) => void;
  onList: (title: PipelineList, role: string) => void;
  onMove: (p: Dossier, stage: Stage) => void;
}

export default function PipelineBoard({
  people,
  roles,
  search,
  preview,
  onOpen,
  onList,
  onMove,
}: Props) {
  const [role, setRole] = useState("");
  const [over, setOver] = useState<Stage | null>(null);
  const compact = useCompactDesk();
  const reduceMotion = useReducedMotion();
  const stagePage = useDeskPage([...stages], compact ? 2 : 6);
  const filterRole = roles.includes(role) ? role : "";
  const { active, archived, overdue, waiting, rows } = pipelineRoster(people, filterRole, search, preview);
  const hireTimes = active
    .filter((p) => p.stage === "Hired" && p.timeToHire !== undefined)
    .map((p) => p.timeToHire!)
    .sort((a, b) => a - b);
  const mid = Math.floor(hireTimes.length / 2);
  const median = hireTimes.length
    ? (hireTimes[mid] + hireTimes[Math.floor((hireTimes.length - 1) / 2)]) / 2
    : undefined;
  function dropProps(stage: Stage) {
    return {
      "data-drop": over === stage || undefined,
      onDragOver: (event: React.DragEvent) => {
        if (
          !event.dataTransfer.types.includes("application/x-hireflow-candidate")
        )
          return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(stage);
      },
      onDragLeave: (event: React.DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setOver(null);
      },
      onDrop: (event: React.DragEvent) => {
        event.preventDefault();
        setOver(null);
        const person = people.find(
          (p) =>
            p.id ===
            event.dataTransfer.getData("application/x-hireflow-candidate"),
        );
        if (person && person.stage !== stage) onMove(person, stage);
      },
    };
  }
  return (
    <>
      {compact ? (
        <div className="compact-board-tools">
          <select
            aria-label="Filter by role"
            value={role}
            onChange={(e) => setRole(e.target.value)}
          >
            <option value="">All open roles</option>
            {roles.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
          <DeskPager {...stagePage} label="stages" />
        </div>
      ) : (
        <div className="role-tabs" aria-label="Filter by role">
          <button
            aria-pressed={!roles.includes(role)}
            onClick={() => setRole("")}
          >
            All open roles{" "}
            <small>{people.filter((p) => p.stage !== "Archived").length}</small>
          </button>
          {roles.map((r) => (
            <button
              key={r}
              aria-pressed={role === r}
              onClick={() => setRole(r)}
            >
              {r}{" "}
              <small>
                {
                  people.filter((p) => p.role === r && p.stage !== "Archived")
                    .length
                }
              </small>
            </button>
          ))}
        </div>
      )}
      <div className="stage-board" aria-label="Hiring stages">
        {stagePage.rows.map((stage) => {
          const index = stages.indexOf(stage);
          const stack = rows(stage);
          const late =
            stage === "Hired"
              ? 0
              : stack.filter((p) => (p.days ?? 0) > 7).length;
          const reviewCount = !late && !preview && ["Applied","Screen"].includes(stage) ? stack.length : 0;
          const depth = Math.min(Math.max(0,stack.length-1),8);
          const stageAges = stack.flatMap(p=>p.days===undefined?[]:[p.days]).sort((a,b)=>a-b);
          const stageMedian = stageAges.length ? (stageAges[Math.floor(stageAges.length/2)]+stageAges[Math.floor((stageAges.length-1)/2)])/2 : null;
          return (
            <section
              key={stage}
              className="stage-column"
              aria-label={stage}
              {...dropProps(stage)}
            >
              <button
                className="stage-heading"
                onClick={() => onList(stage, filterRole)}
                aria-label={`View ${stack.length} candidates in ${stage}`}
              >
                <span>{stage}</span>
                <span className="stage-count">
                  <b key={stack.length}>{stack.length}</b>
                  {(late > 0 || reviewCount > 0) && (
                    <small className="waiting-stamp">{late ? late+" waiting" : reviewCount+" to review"}</small>
                  )}
                </span>
              </button>
              {stack[0] ? (
                <div
                  className="sheet-pile"
                  data-depth={depth}
                >
                  {Array.from(
                    { length: depth },
                    (_, i) => (
                      <i
                        className="under-sheet"
                        key={i}
                        style={{ "--depth": i + 1 } as React.CSSProperties}
                      />
                    ),
                  )}
                  <motion.div
                    key={stack[0].id}
                    layoutId={reduceMotion ? undefined : "sheet-" + stack[0].id}
                    initial={
                      reduceMotion ? false : { opacity: 0, y: 8, rotate: -1.5 }
                    }
                    animate={{ opacity: 1, y: 0, rotate: 0 }}
                    transition={{
                      duration: 0.24,
                      layout: { type: "spring", stiffness: 340, damping: 31 },
                    }}
                  >
                    <CandidateSheet
                      person={stack[0]}
                      onOpen={() => onOpen(stack[0])}
                    />
                  </motion.div>
                  {(late || reviewCount) > 0 && <i aria-hidden="true" className="red-index" />}
                </div>
              ) : (
                <div className="empty-stack">
                  <Files size={23} strokeWidth={1.2} />
                  <span>No candidates</span>
                </div>
              )}
              <button
                className="stack-foot"
                onClick={() => onList(stage, filterRole)}
                aria-label={`View dossiers in ${stage} (${stack.length})`}
              >
                {preview && import.meta.env.MODE !== "recording" && !role && !search && index < 5 ? (
                  <>
                    <strong>{[55, 67, 77, 79, 86][index]}%</strong> move on{" "}
                    <span>· {[3, 4, 4, 6, 5][index]} d median</span>
                  </>
                ) : (
                  <>
                    <strong>{active.length ? Math.round(100*stack.length/active.length) : 0}%</strong> of pipeline
                    {stageMedian!==null && <span> · {stageMedian} d median</span>}
                  </>
                )}
              </button>
            </section>
          );
        })}
      </div>
      <section className="board-footer">
        <div className="waiting-section">
          <div className="section-line">
            <h2>{preview || overdue ? "Waiting too long" : "Ready for review"}</h2>
            <span>
              {preview || overdue
                ? "past each stage’s limit"
                : "applications and screening"}
            </span>
          </div>
          <div className="waiting-row">
            {waiting.slice(0, compact ? 2 : 4).map((p) => (
              <button
                key={p.id}
                className="mini-sheet"
                onClick={() => onOpen(p)}
              >
                <span>
                  <Portrait person={p} />
                  <strong>{p.name}</strong>
                </span>
                <b>{p.role}</b>
                <small>{p.city || p.source}</small>
                <em>
                  {p.days === undefined ? p.stage : `${p.days} d in ${p.stage}`}
                </em>
              </button>
            ))}
            {!waiting.length && (
              <p className="desk-empty">The review queue is clear.</p>
            )}
            {waiting.length > (compact ? 2 : 4) && (
              <button
                className="more-sheets"
                onClick={() => onList("Review queue", filterRole)}
              >
                +{waiting.length - (compact ? 2 : 4)} more
              </button>
            )}
          </div>
        </div>
        <div className="desk-total">
          <span>
            Median time to hire
          </span>
          <div>
            <b title={median === undefined ? "No dated hires on file" : undefined}>{median ?? "—"}</b> days
          </div>
          <small>{active.filter(p=>p.stage!=="Hired").length} in process</small><small>
            {active.filter((p) => p.stage === "Offer").length} at offer stage
          </small>
        </div>
        <button
          className="archive-tray"
          onClick={() => onList("Archived", "")}
          {...dropProps("Archived")}
        >
          <i aria-hidden="true" />
          <span>
            <b>
              <Archive size={16} /> Archived
            </b>
            <small>
              {archived.length} {archived.length === 1 ? "dossier" : "dossiers"}{" "}
              on file
            </small>
            <small>Drop a sheet here to archive</small>
          </span>
        </button>
      </section>
    </>
  );
}

export function NoMatches({ message }: { message: string }) {
  return (
    <div className="desk-empty">
      <X size={17} />
      {message}
    </div>
  );
}
