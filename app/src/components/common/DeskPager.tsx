import { ChevronLeft, ChevronRight } from "lucide-react";
export default function DeskPager({
  page,
  count,
  setPage,
  label,
}: {
  page: number;
  count: number;
  setPage: (n: number) => void;
  label: string;
}) {
  if (count <= 1) return null;
  return (
    <nav className="desk-pager" aria-label={label}>
      <button
        type="button"
        aria-label={"Previous " + label}
        disabled={!page}
        onClick={() => setPage(page - 1)}
      >
        <ChevronLeft size={14} />
      </button>
      <small>
        {page + 1} / {count}
      </small>
      <button
        type="button"
        aria-label={"Next " + label}
        disabled={page + 1 === count}
        onClick={() => setPage(page + 1)}
      >
        <ChevronRight size={14} />
      </button>
    </nav>
  );
}
