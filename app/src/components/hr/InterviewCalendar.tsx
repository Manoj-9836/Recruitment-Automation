import { HostRoomButton } from "./HostRoomButton";
import { useState } from "react";
import { useCompactDesk } from "@/hooks/use-desk-page";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { mondayOf } from "@/data/hiringDesk";
import type { InterviewMeeting } from "@/types/recruitment";

function dayOffset(date: Date, offset: number) {
  const day = new Date(date);
  day.setDate(day.getDate() + offset);
  return day;
}
const clock = (value: string) =>
  new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

export default function InterviewCalendar({
  meetings,
  initialDay,
  onSelectMeeting,
  search,
  error,
  onRetry,
}: {
  meetings: InterviewMeeting[];
  initialDay?:string;
  onSelectMeeting:()=>void;
  search: string;
  error: boolean;
  onRetry: () => void;
}) {
  const anchor=initialDay?new Date(initialDay+"T12:00:00"):new Date();
  const [offset, setOffset] = useState(()=>Math.round((mondayOf(anchor).getTime()-mondayOf(new Date()).getTime())/604800000));
  const [selected, setSelected] = useState("");
  const start = dayOffset(mondayOf(new Date()), offset * 7);
  const end = dayOffset(start, 7);
  const week = meetings
    .filter(
      (m) =>
        new Date(m.startAt) >= start &&
        new Date(m.startAt) < end &&
        [m.candidateName, m.jobRole, m.title]
          .join(" ")
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  const compact = useCompactDesk();
  const [dayIndex, setDayIndex] = useState((anchor.getDay()+6)%7);
  const visibleMeetings = compact
    ? week.filter(
        (m) =>
          new Date(m.startAt).toDateString() ===
          dayOffset(start, dayIndex).toDateString(),
      )
    : week;
  const focus =
    visibleMeetings.find((m) => m.id === selected) ?? visibleMeetings[0];
  const days = Array.from({ length: 7 }, (_, i) => dayOffset(start, i));
  const hours = week.map((m) => new Date(m.startAt).getHours());
  const firstHour = Math.min(9, ...hours);
  const lastHour = Math.max(17, ...hours);
  return (
    <div className="schedule-desk">
      <section className="desk-panel schedule-panel">
        <header className="panel-heading">
          <div>
            <h2>Interview schedule</h2>
            <p>
              Week of{" "}
              {start.toLocaleDateString(undefined, {
                month: "long",
                day: "numeric",
                year: "numeric",
              })}
            </p>
          </div>
          <div className="week-control">
            <button
              aria-label="Previous week"
              onClick={() => setOffset((v) => v - 1)}
            >
              <ChevronLeft />
            </button>
            <button onClick={() => {setOffset(0);setDayIndex((new Date().getDay()+6)%7);}}>Today</button>
            <button
              aria-label="Next week"
              onClick={() => setOffset((v) => v + 1)}
            >
              <ChevronRight />
            </button>
          </div>
        </header>
        {error ? (
          <div role="alert" className="desk-empty">
            Interview schedule unavailable.{" "}
            <button className="paper-button" onClick={onRetry}>
              Retry
            </button>
          </div>
        ) : (
          <div className="schedule-scroll">
            <div className="schedule-grid">
              <div className="time-scale">
                <span />
                {[
                  firstHour,
                  Math.floor((firstHour + lastHour) / 2),
                  lastHour,
                ].map((t) => (
                  <span key={t}>{String(t).padStart(2, "0")}:00</span>
                ))}
              </div>
              {compact && (
                <select
                  className="compact-select"
                  aria-label="Day of interviews"
                  value={dayIndex}
                  onChange={(e) => setDayIndex(Number(e.target.value))}
                >
                  {days.map((d, i) => (
                    <option key={i} value={i}>
                      {d.toLocaleDateString(undefined, {
                        weekday: "long",
                        month: "short",
                        day: "numeric",
                      })}
                    </option>
                  ))}
                </select>
              )}
              {(compact ? [days[dayIndex]] : days).map((day) => {
                const slots = week.filter(
                  (m) =>
                    new Date(m.startAt).toDateString() === day.toDateString(),
                );
                return (
                  <div className="day-lane" key={day.getTime()}>
                    <span className="day-label">
                      <strong>
                        {day.toLocaleDateString(undefined, {
                          weekday: "short",
                        })}
                      </strong>
                      <small>
                        {day.toLocaleDateString(undefined, {
                          month: "short",
                          day: "numeric",
                        })}
                      </small>
                    </span>
                    <div className="day-track">
                      {slots.map((m) => (
                        <button
                          key={m.id}
                          className="slot-chip"
                          aria-pressed={m.id === focus?.id}
                          style={{
                            marginLeft:
                              ((new Date(m.startAt).getHours() - firstHour) /
                                (lastHour - firstHour + 1)) *
                                76 +
                              "%",
                          }}
                          onClick={() => {setSelected(m.id);onSelectMeeting();}}
                          title={m.candidateName + " · " + m.title}
                        >
                          {clock(m.startAt)} <b>{m.candidateName}</b>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>
      <aside className="desk-panel meeting-panel">
        <CalendarDays size={22} />
        <h2>{focus ? focus.candidateName : "No interviews"}</h2>
        {focus ? (
          <>
            <p>{focus.jobRole}</p>
            <hr />
            <h3>{focus.title}</h3><HostRoomButton key={focus.id} meeting={focus}/>
            <p>
              {new Date(focus.startAt).toLocaleDateString(undefined, {
                weekday: "long",
                month: "long",
                day: "numeric",
              })}
            </p>
            <strong>
              {clock(focus.startAt)} – {clock(focus.endAt)}
            </strong>
            <small>
              Times in {Intl.DateTimeFormat().resolvedOptions().timeZone}
            </small>
            <span className="green-stamp">
              {focus.meetingStatus || "Scheduled"}
            </span>
          </>
        ) : (
          <p>Scheduled interviews for this week will appear here.</p>
        )}
        <div className="week-foot">
          <h3>This week</h3>
          <div className="week-bars" aria-hidden="true">
            {days.map((d) => (
              <i
                key={d.getTime()}
                style={{
                  height:
                    4 +
                    ((32 *
                      week.filter(
                        (m) =>
                          new Date(m.startAt).toDateString() ===
                          d.toDateString(),
                      ).length) /
                      Math.max(1, week.length)) *
                      3,
                }}
              />
            ))}
          </div>
          <b className="display-number">{week.length}</b> interviews
        </div>
      </aside>
    </div>
  );
}
