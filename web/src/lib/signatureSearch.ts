import type { Sig } from "./signaturesData";

export type IndexedSignature = {
  sig: Sig;
  searchText: string;
};

export type HighlightSegment = {
  text: string;
  match: boolean;
};

/**
 * Precompute a normalized lowercase search string once per signature record.
 * Matches the exact searchable fields (type, ext, mime, magic) without building
 * strings or compiling regular expressions on every keystroke.
 */
export function buildSignatureIndex(records: readonly Sig[]): IndexedSignature[] {
  return records.map((sig) => ({
    sig,
    searchText: `${sig.type} ${sig.ext} ${sig.mime} ${sig.magic}`.toLowerCase(),
  }));
}

/**
 * Filter pre-indexed signatures by category and trimmed case-insensitive query,
 * preserving exact source ordering.
 */
export function filterSignatures(
  index: readonly IndexedSignature[],
  query: string,
  category: string,
): Sig[] {
  const needle = query.trim().toLowerCase();
  const filterCat = category !== "All";
  if (!filterCat && !needle) {
    return index.map((entry) => entry.sig);
  }
  const out: Sig[] = [];
  for (let i = 0; i < index.length; i++) {
    const entry = index[i]!;
    if (filterCat && entry.sig.cat !== category) continue;
    if (needle && !entry.searchText.includes(needle)) continue;
    out.push(entry.sig);
  }
  return out;
}

/**
 * Split a rendered cell string into plain text and matched substrings without
 * constructing a RegExp or emitting HTML. Only called for rendered rows.
 */
export function splitHighlightSegments(text: string, query: string): HighlightSegment[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [{ text, match: false }];

  const lower = text.toLowerCase();
  const segments: HighlightSegment[] = [];
  let cursor = 0;
  let pos = lower.indexOf(needle, cursor);

  if (pos === -1) return [{ text, match: false }];

  while (pos !== -1) {
    if (pos > cursor) {
      segments.push({ text: text.slice(cursor, pos), match: false });
    }
    const end = pos + needle.length;
    segments.push({ text: text.slice(pos, end), match: true });
    cursor = end;
    pos = lower.indexOf(needle, cursor);
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), match: false });
  }
  return segments;
}
