import IntegrationSettings from "@/components/common/IntegrationSettings";
import { useRef, type ReactNode } from "react";
import {
  PanelsTopLeft,
  ClipboardCheck,
  CalendarClock,
  FileSignature,
  BriefcaseBusiness,
  LogIn,
  LogOut,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import type { DeskView } from "@/data/hiringDesk";

const recording = import.meta.env.MODE === "recording";
const sections = [
  { title: "Pipeline", icon: PanelsTopLeft },
  { title: "Debrief", icon: ClipboardCheck },
  { title: "Interviews", icon: CalendarClock },
  { title: "Offers", icon: FileSignature },
  { title: "Jobs", icon: BriefcaseBusiness },
] as const;

export function DeskMark() {
  return (
    <span className="desk-mark" aria-hidden="true">
      <i />
      <i />
      <b>✓</b>
    </span>
  );
}

export default function DeskShell({
  view,
  onView,
  preview,
  account,
  children,
  counts,
}: {
  view: DeskView;
  onView: (view: DeskView) => void;
  preview: boolean;
  account: () => void;
  children: ReactNode;
  counts: Partial<Record<DeskView, number>>;
}) {
  return (
    <div className="desk">
      <a className="skip-to-desk" href="#desk-main">
        Skip to workspace
      </a>
      <aside className="desk-rail">
        <button
          className="rail-brand"
          title="HireFlow pipeline"
          aria-label="HireFlow pipeline"
          onClick={() => onView("Pipeline")}
        >
          <DeskMark />
        </button>
        <nav aria-label="Recruitment workspace">
          {sections.map(({ title, icon: Icon }) => (
            <button
              type="button"
              key={title}
              className="rail-link"
              aria-current={view === title ? "page" : undefined}
              onClick={() => onView(title)}
            >
              <span className="rail-symbol">
                <Icon />
                {Boolean(counts[title]) && (
                  <small key={counts[title]}>{counts[title]}</small>
                )}
              </span>
              <span>{title}</span>
            </button>
          ))}
        {!preview && <IntegrationSettings rail/>}
        </nav>
        <button className="rail-account" onClick={account}>
          {recording ? <RotateCcw /> : preview ? <LogIn /> : <LogOut />}
          <span>{recording ? "Reset" : preview ? "Sign in" : "Sign out"}</span>
        </button>
      </aside>
      <main id="desk-main" className="desk-main" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}

export function DeskHeading({
  title,
  subtitle,
  search,
  onSearch,
  action,
}: {
  title: string;
  subtitle: string;
  search?: string;
  onSearch?: (value: string) => void;
  action?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <header className="desk-heading">
      <div>
        <div className="title-lockup">
          <h1>{title}</h1>
          <span>HireFlow</span>
        </div>
        <p>{subtitle}</p>
      </div>
      <div className="desk-toolbar">
        {onSearch && (
          <label className="desk-search">
            <Search size={16} aria-hidden="true" />
            <input
              ref={input}
              type="search"
              aria-label={title === "Interviews" ? "Find a candidate or interviewer" : "Search people, roles or cities"}
              placeholder={title === "Interviews" ? "Find a candidate or interviewer" : "Find a person, role or city"}
              value={search}
              onChange={(e) => onSearch(e.target.value)}
            />
            {search && (
              <button
                aria-label="Clear search"
                onClick={() => {
                  onSearch("");
                  input.current?.focus();
                }}
              >
                <X size={14} />
              </button>
            )}
          </label>
        )}
        {action}
      </div>
    </header>
  );
}
