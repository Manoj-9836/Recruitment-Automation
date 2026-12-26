// PDF.js and the server can split the same sentence at different line and
// glyph boundaries. Keep UTF-16 offsets for each original text node.
function compact(value: string) {
  return value.normalize("NFKC").replace(/[\s\u00ad\u200b]/gu, "");
}

export function findEvidence(runs: string[], evidence: string) {
  const needle = compact(evidence);
  if (!needle) return [];
  const pieces = runs.map(compact);
  const start = pieces.join("").indexOf(needle);
  if (start < 0) return [];
  const end = start + needle.length;
  let position = 0;
  const matches: { run: number; from: number; to: number }[] = [];
  for (let run = 0; run < runs.length && position < end; run++) {
    const next = position + pieces[run].length;
    if (next > start && pieces[run]) {
      let offset = 0;
      let from = -1;
      let to = 0;
      for (const glyph of runs[run]) {
        const size = compact(glyph).length;
        if (size && position + size > start && position < end) {
          if (from < 0) from = offset;
          to = offset + glyph.length;
        }
        offset += glyph.length;
        position += size;
      }
      if (from >= 0) matches.push({ run, from, to });
    }
    position = next;
  }
  return matches;
}
