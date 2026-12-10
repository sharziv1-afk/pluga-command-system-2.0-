// No runtime imports: tests load this file directly with --experimental-strip-types.

/**
 * Files in the activities bank (migration 056): a PDF, a Word document, a
 * PowerPoint deck, a spreadsheet or a picture, stored in the private
 * "activity-files" bucket under the activity's own folder.
 *
 * Size (מ״פ, 10.12.2026, migration 057): the free Supabase plan holds 1 GB
 * of files and 5 GB of downloads a month for the whole site, so a file is at
 * most 20 MB, and a PowerPoint deck at most 10 MB — a deck is usually several
 * times heavier than the same deck saved as PDF, so a heavy one is sent back
 * with "save it as PDF".
 */

export const ACTIVITY_FILES_BUCKET = 'activity-files';

/** The bucket's own limit (file_size_limit, migration 057). */
export const MAX_ACTIVITY_FILE_BYTES = 20 * 1024 * 1024;

/** A PowerPoint deck's limit (activity_files_slides_size, migration 057). */
export const MAX_SLIDES_BYTES = 10 * 1024 * 1024;

/** Enough for a lesson plan with its handouts; keeps one card sane. */
export const MAX_FILES_PER_ACTIVITY = 10;

export type ActivityFileKind = 'pdf' | 'word' | 'slides' | 'sheet' | 'image';

/**
 * By extension, not by the browser's file.type: iPhone and some Windows
 * setups hand over an empty or generic type for Office files, and the bucket
 * accepts only the exact types listed here (allowed_mime_types, migration 056).
 */
const TYPES: Record<string, { mime: string; kind: ActivityFileKind }> = {
  pdf: { mime: 'application/pdf', kind: 'pdf' },
  doc: { mime: 'application/msword', kind: 'word' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'word' },
  ppt: { mime: 'application/vnd.ms-powerpoint', kind: 'slides' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', kind: 'slides' },
  xls: { mime: 'application/vnd.ms-excel', kind: 'sheet' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'sheet' },
  jpg: { mime: 'image/jpeg', kind: 'image' },
  jpeg: { mime: 'image/jpeg', kind: 'image' },
  png: { mime: 'image/png', kind: 'image' },
};

/** For the file picker's accept="": extensions and types both, for iPhone. */
export const ACTIVITY_FILE_ACCEPT = [
  ...Object.keys(TYPES).map(ext => `.${ext}`),
  ...new Set(Object.values(TYPES).map(type => type.mime)),
].join(',');

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function activityFileType(name: string): { mime: string; kind: ActivityFileKind } | null {
  return TYPES[fileExtension(name)] ?? null;
}

export function kindFromMime(mime: string): ActivityFileKind {
  return Object.values(TYPES).find(type => type.mime === mime)?.kind ?? 'pdf';
}

/** Why a picked file cannot go in, or null when it can. */
export function activityFileProblem(file: { name: string; size: number }): string | null {
  const type = activityFileType(file.name);
  if (!type) return `"${file.name}": אפשר לצרף PDF, Word, PowerPoint, Excel או תמונה.`;
  if (file.size <= 0) return `"${file.name}" ריק.`;
  if (type.kind === 'slides' && file.size > MAX_SLIDES_BYTES) {
    return `המצגת "${file.name}" כבדה מדי (${fileSizeLabel(file.size)}, מותר עד 10MB). שמור אותה כ־PDF והעלה את ה־PDF: ב־PowerPoint, קובץ ← שמירה בשם ← PDF. ה־PDF בדרך כלל קל בהרבה.`;
  }
  if (file.size > MAX_ACTIVITY_FILE_BYTES) {
    return `"${file.name}" כבד מדי (${fileSizeLabel(file.size)}, מותר עד 20MB).${type.kind === 'pdf' ? ' אפשר לכווץ אותו ב־PowerPoint או ב־Word בשמירה מחדש כ־PDF בגודל מינימלי.' : ' אפשר לשמור אותו כ־PDF ולהעלות את ה־PDF.'}`;
  }
  return null;
}

/**
 * Where the bytes go: the activity's folder, a random name and the original
 * extension. Storage keys cannot hold Hebrew, so the name people see is kept
 * in activity_files.file_name and handed back on download.
 */
export function activityFilePath(activityId: string, fileName: string, randomId: string): string {
  const ext = fileExtension(fileName);
  return `${activityId}/${randomId}${ext ? `.${ext}` : ''}`;
}

export function fileSizeLabel(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
