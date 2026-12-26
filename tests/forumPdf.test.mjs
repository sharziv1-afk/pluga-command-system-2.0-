import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PAGE_HEIGHT,
  PAGE_WIDTH,
  buildImagePdf,
  fitText,
  forumPdfFileName,
  layoutForumPdf,
  submissionSummary,
  wrapText,
} from '../src/lib/forum/pdfExport.ts';

/**
 * Forum report → PDF for Notability, in the company's own landscape template
 * (מ״פ, 28.11.2026): a מפל״ג page and a platoons page, the framework table
 * with nine columns. A cell takes the report's text only when there is text;
 * an empty one is left with writing lines for the pen.
 */

// Every character is half its font size wide — enough to test the layout.
const measure = (text, size) => [...text].length * size * 0.5;

const COLUMNS = ['כוח אדם', 'כוננות', 'ת״ש', 'רפואה', 'בטיחות', 'משמעת', 'בקשות אישיות', 'תכנון מול ביצוע', 'לקח יומי'];
const empty = () => COLUMNS.map(() => '');
const model = (overrides = {}) => ({
  title: 'פורום מוביל — 28.11.2026',
  date: '28.11.2026',
  columns: COLUMNS,
  staffRow: { label: 'מפל״ג', cells: empty() },
  staffBoxes: ['חופ״ל', 'רס״פ', 'משה״ד', 'סמ״פ'].map((title) => ({ title, body: '' })),
  commanderBoxes: [{ title: 'משמעויות עולות', body: '' }, { title: 'דגשים שלי', body: '' }],
  platoonRows: [1, 2, 3, 4].map((n) => ({ label: `מחלקה ${n}`, cells: empty() })),
  extras: [],
  ...overrides,
});
const texts = (page) => page.filter((op) => op.kind === 'text').map((op) => op.text);
const rules = (page) => page.filter((op) => op.kind === 'line' && op.color === '#B9B293');

test('lines wrap to the width, keep the writer\'s line breaks, and cut an over-long word', () => {
  assert.deepEqual(wrapText('אחת שתיים שלוש ארבע', 30, 10, false, measure), ['אחת', 'שתיים', 'שלוש', 'ארבע']);
  assert.deepEqual(wrapText('שורה א\nשורה ב', 1000, 10, false, measure), ['שורה א', 'שורה ב']);
  assert.deepEqual(wrapText('אבגדהוזחטי', 20, 10, false, measure), ['אבגד', 'הוזח', 'טי']);
  for (const line of wrapText('מילה '.repeat(80), 200, 12, false, measure)) assert.ok(measure(line, 12) <= 200, line);
});

test('text shrinks to fit a cell, and is cut with "…" only below the smallest size', () => {
  const short = fitText('תקין', 60, 80, measure);
  assert.equal(short.size, 9);
  assert.equal(short.overflow, false);
  const medium = fitText('מילה '.repeat(30), 60, 80, measure);
  assert.ok(medium.size < 9 && !medium.overflow, `size ${medium.size}`);
  const huge = fitText('מילה '.repeat(400), 60, 80, measure);
  assert.equal(huge.overflow, true);
  assert.ok(huge.lines.at(-1).endsWith('…'));
  assert.ok(huge.lines.length * huge.lineHeight <= 80 + huge.lineHeight);
});

test('a long list of short lines in a wide box runs in columns side by side instead of shrinking', () => {
  // The סמ״פ box on 26.11.2026: fourteen short lines came out at the smallest size.
  const list = Array.from({ length: 14 }, (_, i) => `• שורה ${i + 1}`).join('\n');
  const one = fitText(list, 170, 100, measure, 1);
  const two = fitText(list, 170, 100, measure, 2);
  assert.equal(one.columns, 1);
  assert.equal(two.columns, 2);
  assert.ok(two.size > one.size, `${two.size} > ${one.size}`);
  assert.ok(Math.ceil(two.lines.length / 2) * two.lineHeight <= 100);
  assert.equal(fitText('קצר', 170, 100, measure, 3).columns, 1, 'short text stays in one column');
});

test('the extra page runs in two columns, right first', () => {
  const extras = Array.from({ length: 12 }, (_, i) => ({ title: `סעיף ${i + 1}`, body: 'טקסט '.repeat(80) }));
  const pages = layoutForumPdf(model({ extras }), measure);
  const extraPage = pages[2];
  const titleXs = new Set(extraPage.filter((op) => op.kind === 'text' && op.text.startsWith('סעיף ')).map((op) => Math.round(op.x)));
  assert.equal(titleXs.size, 2, 'two columns');
  const first = extraPage.find((op) => op.kind === 'text' && op.text === 'סעיף 1');
  assert.equal(Math.round(first.x), Math.max(...titleXs), 'the first section is in the right column');
  for (const page of pages.slice(2)) {
    for (const op of page) if (op.kind === 'text') assert.ok(op.y < PAGE_HEIGHT - 30, `${op.text} at ${op.y}`);
  }
});

test('an empty forum: the two template pages, landscape, every cell and box left for the pen', () => {
  const pages = layoutForumPdf(model(), measure);
  assert.equal(pages.length, 2, 'no extra page when nothing else was written');
  assert.ok(PAGE_WIDTH > PAGE_HEIGHT, 'landscape');
  const [staff, platoons] = pages;
  for (const title of ['פורום מוביל', 'תאריך: 28.11.2026', 'מסגרת', 'מפל״ג', 'חופ״ל', 'רס״פ', 'משה״ד', 'סמ״פ', 'משמעויות עולות', 'דגשים שלי']) {
    assert.ok(texts(staff).includes(title), title);
  }
  for (const n of [1, 2, 3, 4]) assert.ok(texts(platoons).includes(`מחלקה ${n}`));
  // Headers wrap to two lines when needed ("תכנון מול" / "ביצוע").
  assert.ok(texts(platoons).includes('כוח אדם'));
  // 9 cells × 4 rows on the platoons page, each with writing lines.
  assert.ok(rules(platoons).length >= 36 * 3, `${rules(platoons).length} writing lines`);
  assert.ok(rules(staff).length >= 9 + 6 * 4);
  // Nothing outside the page.
  for (const page of pages) {
    for (const op of page) {
      if (op.kind === 'text') assert.ok(op.y > 0 && op.y < PAGE_HEIGHT && op.x > 0 && op.x < PAGE_WIDTH, op.text);
      if (op.kind === 'line') assert.ok(Math.max(op.y1, op.y2) < PAGE_HEIGHT - 16 && Math.min(op.x1, op.x2) > 16);
    }
  }
});

test('a written cell gets the text and no writing lines; an empty one keeps its lines', () => {
  const cells = empty();
  cells[0] = 'כולם נוכחים';
  const withText = layoutForumPdf(model({ platoonRows: [{ label: 'מחלקה 1', sublabel: '34/36', cells }, ...model().platoonRows.slice(1)] }), measure);
  const without = layoutForumPdf(model(), measure);
  assert.ok(texts(withText[1]).includes('כולם נוכחים'));
  assert.ok(texts(withText[1]).includes('34/36'), 'the platoon\'s manpower under its name');
  assert.ok(rules(withText[1]).length < rules(without[1]).length, 'the written cell has no lines');
  const boxes = layoutForumPdf(model({ commanderBoxes: [{ title: 'משמעויות עולות', body: 'לחזק משמעת' }, { title: 'דגשים שלי', body: '' }] }), measure);
  assert.ok(texts(boxes[0]).includes('לחזק משמעת'));
  assert.ok(rules(boxes[0]).length < rules(without[0]).length);
});

test('what the template has no place for goes on an extra page — only if written', () => {
  const pages = layoutForumPdf(model({ extras: [{ group: 'מחלקה 2', title: 'לוגיסטיקה', body: 'חסרים 3 מימיות' }, { group: 'מ״פ', title: 'לו״ז מקביל', body: '   ' }] }), measure);
  assert.equal(pages.length, 3);
  assert.ok(texts(pages[2]).includes('נוסף מהפורום'));
  assert.ok(texts(pages[2]).includes('מחלקה 2'), 'the section heading');
  assert.ok(texts(pages[2]).includes('לוגיסטיקה'));
  assert.ok(!texts(pages[2]).includes('לו״ז מקביל'), 'an empty extra is dropped');
});

test('a cell too long even at the smallest size is cut, and its full text continues on the extra page', () => {
  const cells = empty();
  cells[3] = 'חובש '.repeat(500);
  const pages = layoutForumPdf(model({ platoonRows: [{ label: 'מחלקה 3', cells }] }), measure);
  assert.equal(pages.length >= 3, true);
  assert.ok(texts(pages[1]).some((t) => t.endsWith('…')));
  const extra = texts(pages[2]);
  assert.ok(extra.indexOf('מחלקה 3') >= 0 && extra.indexOf('מחלקה 3') < extra.indexOf('רפואה'), 'under its platoon heading');
});

// מ״פ, 15.12.2026: the extra page listed every platoon's cut-off cells first
// and their logistics / next actions after, so one platoon was scattered.
test('the extra page is ordered by section: מפל״ג, מ״פ, then each platoon together', () => {
  const long = 'חובש '.repeat(500);
  const rows = [1, 2, 3, 4].map((n) => ({ label: `מחלקה ${n}`, cells: empty() }));
  rows[1].cells[3] = long; // מחלקה 2 · רפואה is cut off
  rows[0].cells[5] = long; // מחלקה 1 · משמעת is cut off
  const pages = layoutForumPdf(model({
    platoonRows: rows,
    extras: [
      { group: 'מחלקה 1', title: 'לוגיסטיקה', body: 'מימיות' },
      { group: 'מחלקה 2', title: 'לוגיסטיקה', body: 'אפודים' },
      { group: 'מחלקה 2', title: 'פעולות להמשך', body: 'מסדר' },
      { group: 'מ״פ', title: 'לו״ז פלוגתי למחר', body: 'מטווח' },
    ],
  }), measure);
  const all = pages.slice(2).flatMap((page) => texts(page));
  const at = (text, from = 0) => all.indexOf(text, from);
  const company = at('מ״פ');
  const one = at('מחלקה 1');
  const two = at('מחלקה 2');
  assert.ok(company >= 0 && company < one && one < two, 'מ״פ, then מחלקה 1, then מחלקה 2');
  // Everything of מחלקה 1 sits between its heading and מחלקה 2's.
  assert.ok(at('משמעת', one) < two && at('מימיות', one) < two);
  // מחלקה 2: its cut-off רפואה and its own extras, after its heading.
  assert.ok(at('רפואה', two) > two && at('אפודים', two) > two && at('מסדר', two) > two);
  assert.ok(at('לו״ז פלוגתי למחר') > company && at('לו״ז פלוגתי למחר') < one);
});

test('a section that runs into the next column says whose it is', () => {
  const extras = Array.from({ length: 8 }, (_, i) => ({ group: 'מחלקה 3', title: `סעיף ${i + 1}`, body: 'טקסט '.repeat(120) }));
  const pages = layoutForumPdf(model({ extras }), measure);
  const all = pages.slice(2).flatMap((page) => texts(page));
  assert.equal(all.filter((t) => t === 'מחלקה 3').length, 1);
  assert.ok(all.includes('מחלקה 3 (המשך)'));
});

test('the camouflage is the same every time, and the emblem is drawn only when asked', () => {
  const a = layoutForumPdf(model(), measure);
  const b = layoutForumPdf(model(), measure);
  assert.deepEqual(a[0].filter((op) => op.kind === 'ellipse'), b[0].filter((op) => op.kind === 'ellipse'));
  assert.equal(a[0].filter((op) => op.kind === 'image').length, 0);
  const withEmblem = layoutForumPdf(model({ emblem: true }), measure);
  assert.equal(withEmblem[0].filter((op) => op.kind === 'image').length, 1);
});

test('the PDF is well formed: landscape pages, one image each, and a correct xref table', () => {
  const jpegs = [
    { jpeg: Uint8Array.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]), width: 2105, height: 1488 },
    { jpeg: Uint8Array.from([0xff, 0xd8, 4, 5, 0xff, 0xd9]), width: 2105, height: 1488 },
  ];
  const pdf = buildImagePdf(jpegs);
  const text = Buffer.from(pdf).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
  assert.match(text, /\/Type \/Pages \/Kids \[3 0 R 6 0 R\] \/Count 2/);
  assert.equal((text.match(/\/Subtype \/Image/g) ?? []).length, 2);
  assert.match(text, /\/MediaBox \[0 0 841\.89 595\.28\]/);
  assert.ok(Buffer.from(pdf).includes(Buffer.from(jpegs[0].jpeg)));
  const startxref = Number(/startxref\n(\d+)/.exec(text)[1]);
  assert.equal(text.slice(startxref, startxref + 4), 'xref');
  const offsets = [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  assert.equal(offsets.length, 8);
  offsets.forEach((offset, i) => assert.equal(text.slice(offset, offset + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`));
});

test('the file is named by the forum date', () => {
  assert.equal(forumPdfFileName('2026-11-13'), 'forum-2026-11-13.pdf');
  assert.equal(forumPdfFileName('../x'), 'forum-report.pdf');
});

test('the forum page fills the template from the reports, and the phone gets the share sheet', () => {
  const page = readFileSync('src/app/(protected)/forum/page.tsx', 'utf8');
  const render = readFileSync('src/lib/forum/pdfRender.ts', 'utf8');
  const handoff = readFileSync('src/lib/fileHandoff.ts', 'utf8');
  // The nine columns, including the three that never reached the old PDF.
  for (const [key, title] of [['personnel', 'כוח אדם'], ['readiness', 'כוננות'], ['welfare', 'ת״ש'], ['medical', 'רפואה'], ['safety', 'בטיחות'], ['discipline', 'משמעת'], ['personal_requests', 'בקשות אישיות'], ['plan_vs_actual', 'תכנון מול ביצוע'], ['daily_lessons', 'לקח יומי']]) {
    assert.ok(page.includes(`['${key}', '${title}'],`), title);
  }
  assert.match(page, /\{ title: 'משמעויות עולות', body: textOf\(companyContent\?\.company_summary\) \}/);
  assert.match(page, /\{ title: 'דגשים שלי', body: textOf\(companyContent\?\.commander_closing\) \}/);
  for (const title of ['חופ״ל', 'רס״פ', 'משה״ד', 'סמ״פ']) assert.ok(page.includes(`, '${title}'],`), title);
  assert.match(page, /if \(body\) extras\.push/, 'extras only when written');
  assert.match(page, /extras\.push\(\{ group: label, title, body \}\)/, 'a platoon\'s extras under its own section');
  assert.match(page, /extras\.push\(\{ group: COMPANY_GROUP, title, body \}\)/);
  assert.match(page, /const \{ byNumber: platoonByNumber, unidentified \} = assignPlatoonReports\(dailyReports, platoons\);/);
  assert.equal((page.match(/\{pdfButtons\('slate'\)\}/g) ?? []).length, 2, 'next to both WhatsApp buttons');
  assert.match(page, /await import\('@\/lib\/forum\/pdfRender'\)/);
  assert.match(render, /return handOffFile\(blob, fileName, 'application\/pdf'\);/);
  // Only the file: a title beside it makes iOS save a second, text file.
  assert.match(handoff, /await navigator\.share\(\{ files: \[file\] \}\);/);
  assert.match(handoff, /if \(name === 'NotAllowedError'\) return 'needs_tap';/);
  assert.match(render, /await document\.fonts\.ready;/);
  assert.match(render, /ctx\.direction = 'rtl';/);
  assert.match(render, /ctx\.ellipse\(/);
  // Exporting reads the report; it never writes one.
  const exportFn = page.slice(page.indexOf('const exportForumPdf = async'), page.indexOf('const sharePendingPdf = async'));
  assert.doesNotMatch(exportFn, /\.from\(|\.update\(|\.insert\(|\.upsert\(/);
});

// 25.12.2026: on the iPad, who handed in and who is missing at a glance, clear
// row names and more room between the writing lines.
const withStatuses = (platoons, staff) => {
  const base = model();
  return {
    ...base,
    platoonRows: base.platoonRows.map((row, i) => ({ ...row, status: platoons[i] })),
    staffBoxes: base.staffBoxes.map((box, i) => ({ ...box, status: staff[i] })),
  };
};

test('who handed in, who is in draft and who is missing: at the top of both pages and on each slot', () => {
  const pages = layoutForumPdf(withStatuses(['submitted', 'missing', 'submitted', 'draft'], ['submitted', 'submitted', 'missing', 'submitted']), measure);
  for (const page of pages) {
    const all = texts(page);
    assert.ok(all.includes('הוגשו 5 מתוך 8'));
    assert.ok(all.includes('חסרים: מחלקה 2, משה״ד'));
    assert.ok(all.includes('בטיוטה: מחלקה 4'));
  }
  const count = (page, word) => texts(page).filter((t) => t === word).length;
  assert.deepEqual(['הוגש', 'טיוטה', 'חסר'].map((word) => count(pages[0], word)), [3, 0, 1]);
  assert.deepEqual(['הוגש', 'טיוטה', 'חסר'].map((word) => count(pages[1], word)), [2, 1, 1]);
  const done = submissionSummary(withStatuses(Array(4).fill('submitted'), Array(4).fill('submitted')));
  assert.deepEqual(done, { title: 'כל 8 הדוחות הוגשו', missing: '', draft: '' });
});

test('without statuses nothing is said about who is missing', () => {
  assert.equal(submissionSummary(model()), null);
  for (const page of layoutForumPdf(model(), measure)) {
    assert.ok(!texts(page).some((t) => /הוגש|חסר|טיוטה/.test(t)));
  }
});

test('the strip stays between the emblem and the banner, above the table, whoever is missing', () => {
  const kinds = ['submitted', 'draft', 'missing'];
  for (let code = 0; code < 3 ** 8; code += 7) {
    const pick = Array.from({ length: 8 }, (_, i) => kinds[Math.floor(code / 3 ** i) % 3]);
    const summary = submissionSummary(withStatuses(pick.slice(0, 4), pick.slice(4)));
    const lines = [summary.missing, summary.draft].filter(Boolean).flatMap((value) => wrapText(value, 208, 8.5, true, measure));
    assert.ok(lines.length <= 3, `${lines.length} lines: ${lines.join(' | ')}`);
  }
  const page = layoutForumPdf(withStatuses(Array(4).fill('missing'), Array(4).fill('draft')), measure)[0];
  for (const op of page) {
    if (op.kind === 'text' && /^(הוגשו|חסרים|בטיוטה)/.test(op.text)) {
      assert.ok(op.y < 84 && op.x < PAGE_WIDTH / 2 - 100, op.text);
      assert.ok(op.x - measure(op.text, op.size) > 96, 'clear of the emblem');
    }
  }
});

test('writing lines are a notebook\'s width apart, and the row names are bold', () => {
  const page = layoutForumPdf(model(), measure)[1];
  const ys = [...new Set(rules(page).map((op) => op.y1))].sort((a, b) => a - b);
  assert.equal(Math.round(ys[1] - ys[0]), 20);
  assert.equal(page.find((op) => op.kind === 'text' && op.text === 'מחלקה 1').bold, true);
});

test('the page marks submissions only when it surely holds the day\'s reports', () => {
  const page = readFileSync('src/app/(protected)/forum/page.tsx', 'utf8');
  assert.match(page, /const knowsSubmissions = canSeeAll && !isOfflineDaily && loadedDailyScope\.current !== null;/);
  assert.match(page, /if \(!knowsSubmissions\) return undefined;/);
  assert.match(page, /report\.status === 'submitted' \|\| report\.status === 'closed' \? 'submitted' : 'draft'/);
});
