// Forum report → PDF, for writing on it in Notability on the iPad.
//
// The layout is the company's own landscape template (מ״פ, 28.11.2026), the
// one the commanders already write on in Notability:
//   1. מפל״ג — the framework table's מפל״ג row, a box each for חופ״ל, רס״פ,
//      משה״ד and סמ״פ, then "משמעויות עולות" and "דגשים שלי";
//   2. מחלקות — the same table, a row for each platoon.
// Columns: מסגרת · כוח אדם · כוננות · ת״ש · רפואה · בטיחות · משמעת ·
// בקשות אישיות · תכנון מול ביצוע · לקח יומי.
//
// Rule (מ״פ): a cell or box takes the report's text only when there is text;
// then it gets no writing lines. An empty one is left for the pen, with lines.
// Whatever has no place in the template (logistics, next actions, the
// schedules…) goes on a last page — only if there is any text at all — and so
// does the full text of a cell too long to fit even at the smallest size.
//
// Who handed in and who is missing shows at a glance (25.12.2026): a strip
// beside the banner, and a mark on each platoon and staff box. It covers the
// slots the page gives a status, so a box can also go without one.
//
// Pure and import-free: the page builds the model, this lays it out, the
// browser draws it on a canvas (pdfRender.ts: Hebrew shaping and RTL) and
// the JPEG pages are packed into a PDF here, with no PDF library.

/** Where a report stands: handed in, written but not handed in, or not there. */
export type ForumPdfStatus = 'submitted' | 'draft' | 'missing';
export type ForumPdfRow = { label: string; sublabel?: string; cells: string[]; status?: ForumPdfStatus };
export type ForumPdfBox = {
  title: string;
  body: string;
  /** On the extra page: the section it is listed under ("מפל״ג", "מ״פ",
   * "מחלקה 2"…). The page is ordered by section, each under its heading. */
  group?: string;
  status?: ForumPdfStatus;
};

/** The extra-page section of the company commander's own texts. */
export const COMPANY_GROUP = 'מ״פ';
export type ForumPdfModel = {
  /** For the share sheet and the file, e.g. "פורום מוביל — 28.11.2026". */
  title: string;
  /** Printed in the date box, e.g. "28.11.2026". */
  date: string;
  /** The nine field columns, after "מסגרת". */
  columns: string[];
  staffRow: ForumPdfRow;
  staffBoxes: ForumPdfBox[];
  commanderBoxes: ForumPdfBox[];
  platoonRows: ForumPdfRow[];
  /** Forum text the template has no place for. Empty bodies are dropped. */
  extras: ForumPdfBox[];
  /** Draw the battalion emblem (pdfRender passes the image). */
  emblem?: boolean;
};

/** A4 landscape in PDF points. */
export const PAGE_WIDTH = 841.89;
export const PAGE_HEIGHT = 595.28;

export const COLORS = {
  paper: '#ECE7CF',
  ink: '#1F2618',
  frame: '#2F3A22',
  banner: '#5F6E3D',
  bannerText: '#F4F0DC',
  header: '#DCD6B5',
  rule: '#B9B293',
  muted: '#5B5A48',
  submitted: '#2E6B34',
  draft: '#8A5A00',
  missing: '#A3271B',
  camo: ['#4B5A30', '#6F7B45', '#98A06A', '#39442A', '#828B57'],
} as const;

export const LAYOUT = {
  panelInset: 16,
  contentInset: 30,
  tableTop: 84,
  headerHeight: 40,
  labelWidth: 74,
  cellPadding: 4,
  /** Body text shrinks from the first size to the last before it is cut. */
  bodySizes: [9, 8.5, 8, 7.5, 7, 6.5, 6, 5.5],
  lineHeightRatio: 1.28,
  /** About 7 mm on A4, as in a notebook: room for handwriting. */
  writingGap: 20,
  boxTitleSize: 12,
  sectionGap: 10,
} as const;

export type DrawOp =
  | { kind: 'text'; text: string; x: number; y: number; size: number; bold: boolean; color: string; align?: 'right' | 'center' }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; color: string; width?: number }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; lineWidth?: number; radius?: number }
  | { kind: 'poly'; points: Array<[number, number]>; fill: string }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number; rotation: number; fill: string }
  | { kind: 'image'; name: 'emblem'; x: number; y: number; w: number; h: number };

export type LaidOutPage = DrawOp[];

/** Width of `text` in points at `size`, bold or not (the canvas measures it). */
export type Measure = (text: string, size: number, bold: boolean) => number;

/** Splits text into lines no wider than `maxWidth`, keeping the writer's own line breaks. */
export function wrapText(text: string, maxWidth: number, size: number, bold: boolean, measure: Measure): string[] {
  const out: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate, size, bold) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) out.push(line);
      // A single word wider than the line is cut by characters.
      if (measure(word, size, bold) > maxWidth) {
        let chunk = '';
        for (const char of word) {
          if (chunk && measure(chunk + char, size, bold) > maxWidth) {
            out.push(chunk);
            chunk = '';
          }
          chunk += char;
        }
        line = chunk;
      } else {
        line = word;
      }
    }
    out.push(line);
  }
  // No leading or trailing empty lines.
  while (out.length > 1 && out[out.length - 1] === '') out.pop();
  while (out.length > 1 && out[0] === '') out.shift();
  return out;
}

export type FittedText = {
  lines: string[];
  size: number;
  lineHeight: number;
  overflow: boolean;
  /** Lines run down the first column (the right one), then the next. */
  columns: number;
  columnWidth: number;
};

/** Space between the columns of a box's text. */
export const COLUMN_GAP = 12;

/** The "נוסף מהפורום" page: two columns, small text. */
export const EXTRAS = { bodySize: 8, titleSize: 10, columnGap: 18, sectionGap: 8, headingSize: 11, headingHeight: 17 } as const;

/**
 * The largest body size at which `text` fits the box, in one column or — in
 * a wide box, up to `maxColumns` — side by side, so a long list of short
 * lines stays readable instead of shrinking to the smallest size (the סמ״פ
 * box on 26.11.2026). Too long even at the smallest size: as many lines as
 * fit, the last ending in "…", overflow set.
 */
export function fitText(text: string, maxWidth: number, maxHeight: number, measure: Measure, maxColumns = 1): FittedText {
  const sizes = LAYOUT.bodySizes;
  for (const size of sizes) {
    const lineHeight = size * LAYOUT.lineHeightRatio;
    for (let columns = 1; columns <= maxColumns; columns += 1) {
      const columnWidth = (maxWidth - COLUMN_GAP * (columns - 1)) / columns;
      const lines = wrapText(text, columnWidth, size, false, measure);
      if (Math.ceil(lines.length / columns) * lineHeight <= maxHeight) {
        return { lines, size, lineHeight, overflow: false, columns, columnWidth };
      }
    }
  }
  const size = sizes[sizes.length - 1];
  const lineHeight = size * LAYOUT.lineHeightRatio;
  const columns = maxColumns;
  const columnWidth = (maxWidth - COLUMN_GAP * (columns - 1)) / columns;
  const lines = wrapText(text, columnWidth, size, false, measure);
  const room = Math.max(1, Math.floor(maxHeight / lineHeight)) * columns;
  const kept = lines.slice(0, room);
  let last = kept[kept.length - 1] ?? '';
  while (last && measure(`${last}…`, size, false) > columnWidth) last = [...last].slice(0, -1).join('');
  kept[kept.length - 1] = `${last}…`;
  return { lines: kept, size, lineHeight, overflow: true, columns, columnWidth };
}

/** A small deterministic random sequence, so the camouflage is the same every time. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STATUS_LABELS: Record<ForumPdfStatus, string> = { submitted: 'הוגש', draft: 'טיוטה', missing: 'חסר' };

/** The strip beside the banner: its right edge, width and text size. */
const STRIP = { right: PAGE_WIDTH / 2 - 108, width: 208, titleSize: 12, size: 8.5 } as const;

/**
 * Who handed in and who did not, in words, for the top of the two template
 * pages. Empty when the model carries no statuses (the page leaves them out
 * when it cannot be sure it holds every report).
 */
export function submissionSummary(model: Pick<ForumPdfModel, 'platoonRows' | 'staffBoxes'>): { title: string; missing: string; draft: string } | null {
  const slots = [
    ...model.platoonRows.map(({ label, status }) => ({ label, status })),
    ...model.staffBoxes.map(({ title, status }) => ({ label: title, status })),
  ].filter((slot) => slot.status);
  if (slots.length === 0) return null;
  const names = (status: ForumPdfStatus) => slots.filter((slot) => slot.status === status).map((slot) => slot.label).join(', ');
  const submitted = slots.filter((slot) => slot.status === 'submitted').length;
  const missing = names('missing');
  const draft = names('draft');
  return {
    title: submitted === slots.length ? `כל ${slots.length} הדוחות הוגשו` : `הוגשו ${submitted} מתוך ${slots.length}`,
    missing: missing && `חסרים: ${missing}`,
    draft: draft && `בטיוטה: ${draft}`,
  };
}

const hasText = (text: string | undefined | null) => Boolean(text && text.trim());

/**
 * Lays the model out on landscape pages: the מפל״ג page, the platoons page,
 * then — only if there is text for them — the extra pages.
 * Coordinates are points from the top-left; text x is its right edge (RTL)
 * or its centre.
 */
export function layoutForumPdf(model: ForumPdfModel, measure: Measure): LaidOutPage[] {
  const L = LAYOUT;
  const panelLeft = L.panelInset;
  const panelRight = PAGE_WIDTH - L.panelInset;
  const panelTop = L.panelInset;
  const panelBottom = PAGE_HEIGHT - L.panelInset;
  const left = panelLeft + L.contentInset;
  const right = panelRight - L.contentInset;
  const bottom = panelBottom - 22;
  const width = right - left;
  const columnCount = model.columns.length;
  const fieldWidth = (width - L.labelWidth) / Math.max(columnCount, 1);

  const pages: LaidOutPage[] = [];
  const overflow: ForumPdfBox[] = [];
  let ops: DrawOp[] = [];

  const text = (value: string, x: number, y: number, size: number, bold = false, color: string = COLORS.ink, align: 'right' | 'center' = 'right') => {
    ops.push({ kind: 'text', text: value, x, y, size, bold, color, align });
  };
  const line = (x1: number, y1: number, x2: number, y2: number, color: string = COLORS.frame, lineWidth = 1) => {
    ops.push({ kind: 'line', x1, y1, x2, y2, color, width: lineWidth });
  };

  // A dot and the word, so it reads without the colour too: full when handed
  // in, a ring when not. Centred on x, or with its left edge at x.
  const statusMark = (status: ForumPdfStatus, x: number, y: number, align: 'center' | 'left') => {
    const label = STATUS_LABELS[status];
    const size = 9.5;
    const labelWidth = measure(label, size, true);
    const dot = 6;
    const markLeft = align === 'left' ? x : x - (labelWidth + dot + 4) / 2;
    text(label, markLeft + labelWidth, y, size, true, COLORS[status]);
    ops.push({
      kind: 'rect', x: markLeft + labelWidth + 4, y: y - dot - 0.5, w: dot, h: dot, radius: dot / 2,
      stroke: COLORS[status], lineWidth: 1.2, ...(status === 'submitted' ? { fill: COLORS.submitted } : {}),
    });
  };

  const summary = submissionSummary(model);
  const summaryStrip = () => {
    if (!summary) return;
    let y = 38;
    text(summary.title, STRIP.right, y, STRIP.titleSize, true, summary.missing || summary.draft ? COLORS.ink : COLORS.submitted);
    for (const [value, color] of [[summary.missing, COLORS.missing], [summary.draft, COLORS.draft]] as const) {
      if (!value) continue;
      for (const textLine of wrapText(value, STRIP.width, STRIP.size, true, measure)) {
        y += 12;
        text(textLine, STRIP.right, y, STRIP.size, true, color);
      }
    }
  };

  const startPage = (sheetTitle: string) => {
    ops = [];
    pages.push(ops);
    // Camouflage behind the panel: blobs over the whole page, then the paper on top.
    ops.push({ kind: 'rect', x: 0, y: 0, w: PAGE_WIDTH, h: PAGE_HEIGHT, fill: COLORS.camo[4] });
    const random = seeded(601 + pages.length);
    for (let i = 0; i < 220; i += 1) {
      ops.push({
        kind: 'ellipse',
        cx: random() * PAGE_WIDTH,
        cy: random() * PAGE_HEIGHT,
        rx: 10 + random() * 34,
        ry: 6 + random() * 18,
        rotation: random() * Math.PI,
        fill: COLORS.camo[Math.floor(random() * 4)],
      });
    }
    ops.push({ kind: 'rect', x: panelLeft, y: panelTop, w: panelRight - panelLeft, h: panelBottom - panelTop, fill: COLORS.paper, stroke: COLORS.frame, lineWidth: 1.4, radius: 4 });
    // Dark corner triangles, as on the template.
    const c = 30;
    ops.push({ kind: 'poly', points: [[panelLeft, panelTop], [panelLeft + c, panelTop], [panelLeft, panelTop + c]], fill: COLORS.frame });
    ops.push({ kind: 'poly', points: [[panelRight, panelTop], [panelRight - c, panelTop], [panelRight, panelTop + c]], fill: COLORS.frame });
    ops.push({ kind: 'poly', points: [[panelLeft, panelBottom], [panelLeft + c, panelBottom], [panelLeft, panelBottom - c]], fill: COLORS.frame });
    ops.push({ kind: 'poly', points: [[panelRight, panelBottom], [panelRight - c, panelBottom], [panelRight, panelBottom - c]], fill: COLORS.frame });

    // The banner, centred.
    const bannerWidth = 200;
    const bannerX = PAGE_WIDTH / 2 - bannerWidth / 2;
    ops.push({ kind: 'rect', x: bannerX, y: 30, w: bannerWidth, h: 38, fill: COLORS.banner, stroke: COLORS.frame, lineWidth: 1.6, radius: 8 });
    text(sheetTitle, PAGE_WIDTH / 2, 57, 22, true, COLORS.bannerText, 'center');
    if (model.emblem) ops.push({ kind: 'image', name: 'emblem', x: left, y: 24, w: 50, h: 50 });

    // The date box, top right.
    ops.push({ kind: 'rect', x: right - 160, y: 36, w: 160, h: 28, stroke: COLORS.frame, lineWidth: 1 });
    text(`תאריך: ${model.date}`, right - 8, 55, 12, false, COLORS.ink);
  };

  // Ruled writing lines from y down to the bottom of the box.
  const writingLines = (x1: number, x2: number, top: number, boxBottom: number) => {
    for (let y = top + L.writingGap; y <= boxBottom - 4; y += L.writingGap) line(x1, y, x2, y, COLORS.rule, 0.6);
  };

  // A cell or box body: its text when there is any, writing lines when not.
  const body = (value: string, boxLeft: number, boxRight: number, top: number, boxBottom: number, overflowTitle: string, overflowGroup: string, maxColumns = 1) => {
    const innerLeft = boxLeft + L.cellPadding;
    const innerRight = boxRight - L.cellPadding;
    if (!hasText(value)) {
      writingLines(innerLeft, innerRight, top, boxBottom);
      return;
    }
    const fitted = fitText(value.trim(), innerRight - innerLeft, boxBottom - top - L.cellPadding, measure, maxColumns);
    const perColumn = Math.ceil(fitted.lines.length / fitted.columns);
    fitted.lines.forEach((textLine, index) => {
      const column = Math.floor(index / perColumn);
      const y = top + (index - column * perColumn + 1) * fitted.lineHeight;
      const x = innerRight - column * (fitted.columnWidth + COLUMN_GAP);
      if (textLine) text(textLine, x, y - fitted.lineHeight * 0.22, fitted.size);
    });
    if (fitted.overflow) overflow.push({ group: overflowGroup, title: overflowTitle, body: value.trim() });
  };

  // The framework table: a header row and the given rows, from `top` to `tableBottom`.
  const table = (rows: ForumPdfRow[], top: number, tableBottom: number) => {
    const rowHeight = (tableBottom - top - L.headerHeight) / Math.max(rows.length, 1);
    const columnRight = (index: number) => right - L.labelWidth - index * fieldWidth;

    ops.push({ kind: 'rect', x: left, y: top, w: width, h: L.headerHeight, fill: COLORS.header });
    // The names of the rows stand out from what is written beside them.
    ops.push({ kind: 'rect', x: right - L.labelWidth, y: top + L.headerHeight, w: L.labelWidth, h: tableBottom - top - L.headerHeight, fill: COLORS.header });
    line(left, top + L.headerHeight, right, top + L.headerHeight, COLORS.frame, 1.4);
    rows.forEach((_, index) => {
      if (index > 0) line(left, top + L.headerHeight + index * rowHeight, right, top + L.headerHeight + index * rowHeight, COLORS.frame, 1.2);
    });
    line(right - L.labelWidth, top, right - L.labelWidth, tableBottom, COLORS.frame, 1.2);
    for (let i = 1; i < columnCount; i += 1) line(columnRight(i), top, columnRight(i), tableBottom, COLORS.frame, 1);
    ops.push({ kind: 'rect', x: left, y: top, w: width, h: tableBottom - top, stroke: COLORS.frame, lineWidth: 1.6 });

    // Headers: bold, centred, wrapped to two lines when needed.
    const headerCell = (label: string, cellRight: number, cellWidth: number) => {
      const lines = wrapText(label, cellWidth - 6, 11.5, true, measure).slice(0, 2);
      const centre = cellRight - cellWidth / 2;
      const firstY = top + L.headerHeight / 2 + (lines.length === 1 ? 4 : -2);
      lines.forEach((headerLine, i) => text(headerLine, centre, firstY + i * 13, 11.5, true, COLORS.ink, 'center'));
    };
    headerCell('מסגרת', right, L.labelWidth);
    model.columns.forEach((column, index) => headerCell(column, columnRight(index), fieldWidth));

    rows.forEach((row, rowIndex) => {
      const rowTop = top + L.headerHeight + rowIndex * rowHeight;
      const rowBottom = rowTop + rowHeight;
      const centre = right - L.labelWidth / 2;
      const labelY = rowTop + rowHeight / 2 + (row.sublabel ? 0 : 5);
      text(row.label, centre, labelY, 13, true, COLORS.ink, 'center');
      if (row.status) statusMark(row.status, centre, labelY - 20, 'center');
      if (row.sublabel) text(row.sublabel, centre, labelY + 14, 9, false, COLORS.muted, 'center');
      row.cells.forEach((cell, columnIndex) => {
        const cellRight = columnRight(columnIndex);
        body(cell ?? '', cellRight - fieldWidth, cellRight, rowTop + 2, rowBottom, model.columns[columnIndex], row.label);
      });
    });
  };

  // A row of boxes side by side (first on the right), each titled.
  const boxes = (items: ForumPdfBox[], top: number, boxesBottom: number, group: string) => {
    const boxWidth = width / Math.max(items.length, 1);
    ops.push({ kind: 'rect', x: left, y: top, w: width, h: boxesBottom - top, stroke: COLORS.frame, lineWidth: 1.6 });
    items.forEach((item, index) => {
      const boxRight = right - index * boxWidth;
      const boxLeft = boxRight - boxWidth;
      if (index > 0) line(boxRight, top, boxRight, boxesBottom, COLORS.frame, 1.2);
      text(item.title, boxRight - 10, top + 20, L.boxTitleSize, true);
      if (item.status) statusMark(item.status, boxLeft + 10, top + 19, 'left');
      // A box is wide: a long list runs in columns side by side, small
      // (the iPad zooms — מ״פ, 28.11.2026), rather than one long thin column.
      body(item.body, boxLeft + 6, boxRight - 6, top + 26, boxesBottom, item.title, group, boxWidth > 300 ? 3 : 2);
    });
  };

  // 1. מפל״ג.
  startPage('פורום מוביל');
  summaryStrip();
  const staffTableBottom = L.tableTop + L.headerHeight + 76;
  table([model.staffRow], L.tableTop, staffTableBottom);
  const staffBoxesTop = staffTableBottom + L.sectionGap + 6;
  const staffBoxesBottom = staffBoxesTop + 128;
  boxes(model.staffBoxes, staffBoxesTop, staffBoxesBottom, model.staffRow.label);
  boxes(model.commanderBoxes, staffBoxesBottom + L.sectionGap + 6, bottom, COMPANY_GROUP);

  // 2. The platoons.
  startPage('פורום מוביל');
  summaryStrip();
  table(model.platoonRows, L.tableTop, bottom);

  // 3. Everything else with text, in two columns side by side, small (the
  // iPad zooms — מ״פ, 28.11.2026): the right column first, then the left,
  // then a new page.
  // By section (מ״פ, 15.12.2026: "it gets messy"): it used to list every
  // cut-off cell of every platoon first and only then each platoon's
  // logistics and next actions, so one platoon was scattered over the page.
  // Now each section — מפל״ג, מ״פ, then the platoons in order — is together
  // under its own heading, in the order the template's pages have them.
  const groupOrder = [model.staffRow.label, COMPANY_GROUP, ...model.platoonRows.map((row) => row.label)];
  const written = [...overflow, ...model.extras.filter((extra) => hasText(extra.body))];
  for (const extra of written) if (extra.group && !groupOrder.includes(extra.group)) groupOrder.push(extra.group);
  const rank = (group?: string) => (group ? groupOrder.indexOf(group) : groupOrder.length);
  const extras = written
    .map((extra, index) => ({ extra, index }))
    .sort((a, b) => rank(a.extra.group) - rank(b.extra.group) || a.index - b.index)
    .map(({ extra }) => extra);
  if (extras.length > 0) {
    const size = EXTRAS.bodySize;
    const lineHeight = size * 1.35;
    const columnWidth = (width - EXTRAS.columnGap) / 2;
    let column = 0;
    let y = 0;
    const columnRight = () => right - column * (columnWidth + EXTRAS.columnGap);
    const startExtras = () => {
      startPage('נוסף מהפורום');
      column = 0;
      y = L.tableTop;
    };
    let group: string | undefined;
    const heading = (label: string) => {
      ops.push({ kind: 'rect', x: columnRight() - columnWidth, y, w: columnWidth, h: EXTRAS.headingHeight, fill: COLORS.header, stroke: COLORS.frame, lineWidth: 0.8, radius: 3 });
      text(label, columnRight() - 6, y + EXTRAS.headingHeight - 5, EXTRAS.headingSize, true);
      y += EXTRAS.headingHeight + 4;
    };
    const nextColumn = () => {
      if (column === 0) {
        column = 1;
        y = L.tableTop;
      } else {
        startExtras();
      }
      // A section that runs on says whose it is at the top of the new column.
      if (group) heading(`${group} (המשך)`);
    };
    startExtras();
    for (const extra of extras) {
      const lines = wrapText(extra.body.trim(), columnWidth - 8, size, false, measure);
      if (!extra.group && group) {
        group = undefined;
        y += EXTRAS.sectionGap;
      }
      const opensGroup = Boolean(extra.group) && extra.group !== group;
      const headingSpace = opensGroup ? EXTRAS.headingHeight + 4 + EXTRAS.sectionGap : 0;
      // A heading or a title never sits alone at the bottom of a column.
      if (y + headingSpace + EXTRAS.titleSize + 6 + lineHeight * Math.min(lines.length, 2) > bottom) {
        if (opensGroup) group = undefined;
        nextColumn();
      }
      if (opensGroup) {
        if (y > L.tableTop) y += EXTRAS.sectionGap;
        group = extra.group;
        heading(extra.group!);
      }
      y += EXTRAS.titleSize + 2;
      text(extra.title, columnRight(), y, EXTRAS.titleSize, true);
      line(columnRight() - columnWidth, y + 4, columnRight(), y + 4, COLORS.rule, 0.8);
      y += 4;
      for (const textLine of lines) {
        if (y + lineHeight > bottom) nextColumn();
        y += lineHeight;
        if (textLine) text(textLine, columnRight() - 6, y, size);
      }
      y += EXTRAS.sectionGap;
    }
  }

  return pages;
}

const encoder = new TextEncoder();

/**
 * A PDF whose every page is one full-page JPEG (A4 landscape). Object
 * layout: 1 catalog, 2 page tree, then per page: page, content stream, image.
 */
export function buildImagePdf(images: Array<{ jpeg: Uint8Array; width: number; height: number }>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (part: Uint8Array | string) => {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const startObject = (id: number) => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
  };

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const pageIds = images.map((_, i) => 3 + i * 3);

  startObject(1);
  push('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  startObject(2);
  push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${images.length} >>\nendobj\n`);

  const w = PAGE_WIDTH.toFixed(2);
  const h = PAGE_HEIGHT.toFixed(2);
  images.forEach((image, i) => {
    const pageId = pageIds[i];
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    startObject(pageId);
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im${i} ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`);
    const content = `q ${w} 0 0 ${h} 0 0 cm /Im${i} Do Q`;
    startObject(contentId);
    push(`<< /Length ${encoder.encode(content).length} >>\nstream\n${content}\nendstream\nendobj\n`);
    startObject(imageId);
    push(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.jpeg.length} >>\nstream\n`);
    push(image.jpeg);
    push('\nendstream\nendobj\n');
  });

  const objectCount = 2 + images.length * 3;
  const xrefStart = length;
  let xref = `xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= objectCount; id += 1) xref += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  push(xref);
  push(`trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** "forum-2026-11-13.pdf" */
export function forumPdfFileName(dateKey: string): string {
  return `forum-${/^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : 'report'}.pdf`;
}
