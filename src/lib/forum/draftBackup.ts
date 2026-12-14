// No runtime imports: tests load this file directly with --experimental-strip-types.

/**
 * A copy, on this device, of report text that was typed but not yet saved.
 *
 * Before this (13.12.2026) the text lived only in the page's memory: when
 * iPhone Safari reloaded the tab after a switch to WhatsApp, or the login
 * expired and the app went back to the sign-in screen, everything typed since
 * the last "שמור" was gone. The copy is written on every change, removed once
 * the text is saved, and offered back when the same report opens again — but
 * only if the report on the server has not changed since, so it never brings
 * back text over someone else's newer save.
 */

export const DRAFT_BACKUP_PREFIX = 'forum:draft:';
export const DRAFT_BACKUP_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

export interface DraftBackup<T> {
  draft: T;
  /** updated_at of the server row the text was typed over; null when there was no row yet. */
  baseUpdatedAt: string | null;
  savedAt: number;
}

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

export function draftBackupKey(scope: string) {
  return `${DRAFT_BACKUP_PREFIX}${scope}`;
}

export function writeDraftBackup<T>(storage: DraftStorage, scope: string, draft: T, baseUpdatedAt: string | null, now = Date.now()) {
  try {
    const backup: DraftBackup<T> = { draft, baseUpdatedAt, savedAt: now };
    storage.setItem(draftBackupKey(scope), JSON.stringify(backup));
  } catch {
    /* storage full or unavailable: the form still works, just without the copy */
  }
}

export function readDraftBackup<T>(storage: DraftStorage, scope: string, now = Date.now()): DraftBackup<T> | null {
  try {
    const raw = storage.getItem(draftBackupKey(scope));
    if (!raw) return null;
    const backup = JSON.parse(raw) as DraftBackup<T>;
    if (!backup || typeof backup !== 'object' || !backup.draft || typeof backup.savedAt !== 'number') return null;
    if (now - backup.savedAt > DRAFT_BACKUP_MAX_AGE_MS) return null;
    return backup;
  } catch {
    return null;
  }
}

export function clearDraftBackup(storage: DraftStorage, scope: string) {
  try {
    storage.removeItem(draftBackupKey(scope));
  } catch {
    /* ignore */
  }
}

/** Drops copies older than DRAFT_BACKUP_MAX_AGE_MS, so a shared device does not keep old text. */
export function pruneDraftBackups(storage: DraftStorage, now = Date.now()) {
  try {
    const stale: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (!key?.startsWith(DRAFT_BACKUP_PREFIX)) continue;
      try {
        const backup = JSON.parse(storage.getItem(key) ?? 'null') as DraftBackup<unknown> | null;
        if (!backup || typeof backup.savedAt !== 'number' || now - backup.savedAt > DRAFT_BACKUP_MAX_AGE_MS) stale.push(key);
      } catch {
        stale.push(key);
      }
    }
    stale.forEach(key => storage.removeItem(key));
  } catch {
    /* ignore */
  }
}

/**
 * Whether a copy should be put back into the form: it was typed over the same
 * server version that is there now, and it actually differs from what the
 * form would otherwise show.
 */
export function shouldRestoreDraftBackup<T extends object>(
  backup: DraftBackup<T> | null,
  serverUpdatedAt: string | null,
  formDraft: T,
  fields: readonly (keyof T)[],
): boolean {
  if (!backup) return false;
  if (backup.baseUpdatedAt !== serverUpdatedAt) return false;
  return fields.some(field => backup.draft[field] !== undefined && backup.draft[field] !== formDraft[field]);
}
