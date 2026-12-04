/**
 * Reads an activity's free-text "איך מעבירים" into blocks the page can lay
 * out: a short "label:" line opens a section ("מטרה:", "מהלך:", "דגשים:"),
 * "1." lines are steps, "•" / "*" / "-" lines are bullets, anything else is a
 * paragraph. Whatever a person types still shows — nothing is dropped, an
 * unrecognised line is just a paragraph.
 */

export type DetailBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'steps'; items: string[] }
  | { kind: 'bullets'; items: string[] };

const HEADING = /^([^\d:•*\-][^:]{0,23}):\s*(.*)$/;
const STEP = /^\d{1,2}[.)]\s+(.+)$/;
const BULLET = /^[•*\-]\s+(.+)$/;

export function parseActivityDetails(text: string): DetailBlock[] {
  const blocks: DetailBlock[] = [];
  const push = (kind: 'steps' | 'bullets', item: string) => {
    const last = blocks[blocks.length - 1];
    if (last && last.kind === kind) last.items.push(item);
    else blocks.push({ kind, items: [item] });
  };

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const step = line.match(STEP);
    if (step) { push('steps', step[1].trim()); continue; }
    const bullet = line.match(BULLET);
    if (bullet) { push('bullets', bullet[1].trim()); continue; }
    const heading = line.match(HEADING);
    if (heading) {
      blocks.push({ kind: 'heading', text: heading[1].trim() });
      if (heading[2].trim()) blocks.push({ kind: 'paragraph', text: heading[2].trim() });
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (last && last.kind === 'paragraph') last.text = `${last.text} ${line}`;
    else blocks.push({ kind: 'paragraph', text: line });
  }
  return blocks;
}
