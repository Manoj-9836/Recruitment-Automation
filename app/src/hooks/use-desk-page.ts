import { useState, useSyncExternalStore } from "react";

const compact = window.matchMedia("(max-width: 900px), (max-height: 620px)");
function subscribe(notify: () => void) {
  compact.addEventListener("change", notify);
  return () => compact.removeEventListener("change", notify);
}
export function useCompactDesk() {
  return useSyncExternalStore(subscribe, () => compact.matches);
}

export function useDeskPage<T>(items: T[], size: number) {
  const [position, setPosition] = useState(0);
  const count = Math.max(1, Math.ceil(items.length / size));
  const page = Math.min(position, count - 1);
  return {
    rows: items.slice(page * size, (page + 1) * size),
    page,
    count,
    setPage: setPosition,
  };
}
