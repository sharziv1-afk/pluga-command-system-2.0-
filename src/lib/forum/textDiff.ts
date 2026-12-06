/**
 * What is new in today's forum report text compared with the previous report
 * (מ״פ, 06.12.2026): a day's report starts as a copy of the last one, so the
 * reader wants to see at a glance what was added or changed since.
 *
 * Word level: the current text is split into words and whitespace, the words
 * are matched against the previous text's words (longest common
 * subsequence), and every current word that is not part of that match is
 * "added". A changed word counts as added; a deleted word simply is not shown
 * (the reader sees today's text, with what is new marked). Whitespace between
 * two added words is marked too, so a new phrase reads as one span.
 *
 * Pure (no React), so it is unit-tested directly.
 */

export type DiffSegment = { text: string; added: boolean };

/** Above this many word pairs the LCS table is too big; compare by line. */
const MAX_WORD_PAIRS = 1_500_000;

function lcsKeep(previous: string[], current: string[]): boolean[] {
  const n = previous.length;
  const m = current.length;
  // lengths[i][j] = LCS of previous[i..] and current[j..], one flat array.
  const width = m + 1;
  const lengths = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lengths[i * width + j] = previous[i] === current[j]
        ? lengths[(i + 1) * width + j + 1] + 1
        : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
    }
  }
  const keep = new Array<boolean>(m).fill(false);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (previous[i] === current[j]) { keep[j] = true; i += 1; j += 1; }
    else if (lengths[(i + 1) * width + j] >= lengths[i * width + j + 1]) i += 1;
    else j += 1;
  }
  return keep;
}

function merge(parts: DiffSegment[]): DiffSegment[] {
  const out: DiffSegment[] = [];
  for (const part of parts) {
    if (!part.text) continue;
    const last = out[out.length - 1];
    if (last && last.added === part.added) last.text += part.text;
    else out.push({ ...part });
  }
  return out;
}

/** Line-level fallback for very long texts: a line not in the previous text is new. */
function diffByLine(previous: string, current: string): DiffSegment[] {
  const before = new Set(previous.split('\n').map(line => line.trim()));
  const lines = current.split('\n');
  return merge(lines.map((line, index) => ({
    text: index < lines.length - 1 ? `${line}\n` : line,
    added: line.trim().length > 0 && !before.has(line.trim()),
  })));
}

export function diffAddedWords(previous: string, current: string): DiffSegment[] {
  if (!current) return [];
  if (!previous.trim()) return [{ text: current, added: current.trim().length > 0 }];

  const tokens = current.split(/(\s+)/).filter(token => token.length > 0);
  const currentWords = tokens.filter(token => !/^\s+$/.test(token));
  const previousWords = previous.split(/\s+/).filter(Boolean);
  if (currentWords.length * previousWords.length > MAX_WORD_PAIRS) return diffByLine(previous, current);

  const keep = lcsKeep(previousWords, currentWords);
  const parts: DiffSegment[] = [];
  let wordIndex = 0;
  for (let t = 0; t < tokens.length; t += 1) {
    const token = tokens[t];
    if (/^\s+$/.test(token)) {
      // Whitespace joins an added span only when both neighbours are added.
      const prevAdded = parts.length > 0 && parts[parts.length - 1].added;
      const nextAdded = wordIndex < currentWords.length && !keep[wordIndex];
      parts.push({ text: token, added: prevAdded && nextAdded });
    } else {
      parts.push({ text: token, added: !keep[wordIndex] });
      wordIndex += 1;
    }
  }
  return merge(parts);
}

/** True when anything in the segments is marked as new. */
export function hasAddedText(segments: DiffSegment[]): boolean {
  return segments.some(segment => segment.added && segment.text.trim().length > 0);
}
