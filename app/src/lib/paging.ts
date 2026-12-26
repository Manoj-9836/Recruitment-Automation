export type Page<T> = { items: T[]; nextCursor?: string | null };

/** A broken server cursor must never start an unbounded sequence of requests. */
export async function collectPages<T>(
  load: (after?: string) => Promise<Page<T>>,
  signal?: AbortSignal,
): Promise<T[]> {
  const items: T[] = [];
  const seen = new Set<string>();
  let after: string | undefined;
  for (;;) {
    signal?.throwIfAborted();
    const page = await load(after);
    signal?.throwIfAborted();
    items.push(...page.items);
    if (!page.nextCursor) return items;
    after = page.nextCursor;
    if (seen.has(after)) throw new Error("Repeated pagination cursor.");
    seen.add(after);
  }
}

export function mergeChanges<T extends { id: string; revision?: number }>(
  current: T[], changes: { items: T[]; deleted: string[] },
): T[] {
  const byId = new Map(current.map(item => [item.id, item]));
  for (const id of changes.deleted) byId.delete(id);
  for (const item of changes.items) {
    if ((byId.get(item.id)?.revision ?? 0) <= (item.revision ?? 0)) byId.set(item.id, item);
  }
  return Array.from(byId.values());
}

export function retryDelay(baseMs: number, failures: number) {
  return Math.min(120_000, baseMs * 2 ** failures);
}
