export type CandidateUpdate<T> = {
  items: T[];
  cursor?: string;
  deleted?: string[];
};

// HTTP packets can split both JSON records and individual UTF-8 characters.
// Only complete lines advance the caller's reconnect cursor.
export async function readCandidateStream<T>(
  stream: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  receive: (update: CandidateUpdate<T>) => void,
  onActivity: () => void,
) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let partial = "";
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done || signal.aborted) return;
      onActivity();
      const lines = (partial + decoder.decode(value, { stream: true })).split("\n");
      partial = lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        const update = JSON.parse(line);
        if (!Array.isArray(update.items)) throw new Error("Invalid candidate update");
        receive(update);
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
