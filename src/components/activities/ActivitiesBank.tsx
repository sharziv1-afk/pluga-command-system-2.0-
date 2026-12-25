'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronLeft, Clock, Download, FileSpreadsheet, FileText, HeartHandshake, Image as ImageIcon, Lightbulb, Package, Paperclip, Pencil, Plus, Presentation, Search, Shield, Sparkles, Timer, Trash2, Upload, UserRound, Users, X, type LucideIcon } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { GlassCard } from '@/components/ui/GlassCard';
import { GlossyButton } from '@/components/ui/GlossyButton';
import { MetricCard } from '@/components/ui/MetricCard';
import { SkeletonCard } from '@/components/ui/Skeleton';
import { CommandConfirmDialog, CommandOverlay } from '@/components/ui/CommandDialog';
import { CommandButton } from '@/components/ui/CommandButton';
import { CommandInput } from '@/components/ui/CommandField';
import { AutoGrowTextarea } from '@/components/ui/AutoGrowTextarea';
import { createAuditLog } from '@/lib/audit';
import { useApp } from '@/lib/context/AppContext';
import { hasCommanderAccess } from '@/lib/permissions';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';
import { logSupabaseError } from '@/lib/supabase/error';
import { didRowsUpdate } from '@/lib/supabase/assertUpdated';
import { cn } from '@/lib/utils';
import { parseActivityDetails } from '@/lib/activities/details';
import {
  ACTIVITY_FILES_BUCKET,
  ACTIVITY_FILE_ACCEPT,
  MAX_FILES_PER_ACTIVITY,
  activityFilePath,
  activityFileProblem,
  activityFileType,
  fileSizeLabel,
  kindFromMime,
  type ActivityFileKind,
} from '@/lib/activities/files';

/**
 * The activities bank (מ״פ, 04.12.2026): short activities a commander can take
 * and run with the platoon without much planning. Anyone adds one; everyone
 * sees all of them; a card opens to the full description. Whoever added an
 * activity, or a commander, can edit or remove it (migration 053).
 *
 * 10.12.2026: an activity also carries files — a lesson plan as PDF, Word or
 * PowerPoint — that anyone signed in downloads (migration 056). An activity
 * may be a file alone, with no written description.
 */

export const ACTIVITY_CATEGORIES = ['היכרות', 'גיבוש', 'צבאי', 'חינוך', 'אחר'] as const;
type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];

type ActivityFile = {
  id: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
};

type Activity = {
  id: string;
  title: string;
  category: ActivityCategory;
  duration_minutes: number;
  summary: string | null;
  equipment: string | null;
  details: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  activity_files: ActivityFile[];
};

// The tinted icon tile is the same one the mentoring and dashboard cards use.
const CATEGORY_STYLE: Record<ActivityCategory, { icon: LucideIcon; tile: string }> = {
  'היכרות': { icon: Users, tile: 'text-[var(--color-info)] bg-[var(--color-info)]/10' },
  'גיבוש': { icon: HeartHandshake, tile: 'text-[var(--color-warning)] bg-[var(--color-warning)]/10' },
  'צבאי': { icon: Shield, tile: 'text-[var(--color-action-on-surface)] bg-[var(--brand)]/10' },
  'חינוך': { icon: BookOpen, tile: 'text-[var(--color-teal)] bg-[var(--color-teal)]/10' },
  'אחר': { icon: Sparkles, tile: 'text-[var(--text-secondary)] bg-[var(--surface-muted)]' },
};

const FILE_STYLE: Record<ActivityFileKind, { icon: LucideIcon; tile: string; label: string }> = {
  pdf: { icon: FileText, tile: 'text-[var(--color-danger)] bg-[var(--color-danger)]/10', label: 'PDF' },
  word: { icon: FileText, tile: 'text-[var(--color-info)] bg-[var(--color-info)]/10', label: 'Word' },
  slides: { icon: Presentation, tile: 'text-[var(--color-warning)] bg-[var(--color-warning)]/10', label: 'PowerPoint' },
  sheet: { icon: FileSpreadsheet, tile: 'text-[var(--color-success)] bg-[var(--color-success)]/10', label: 'Excel' },
  image: { icon: ImageIcon, tile: 'text-[var(--color-teal)] bg-[var(--color-teal)]/10', label: 'תמונה' },
};

function filesLabel(count: number) {
  return count === 1 ? 'קובץ אחד' : `${count} קבצים`;
}

/** "קצרות" — the MetricCard that filters to activities this short or shorter. */
const QUICK_MINUTES = 15;

type ActivityForm = {
  title: string;
  category: ActivityCategory;
  duration: string;
  summary: string;
  equipment: string;
  details: string;
};

const emptyForm: ActivityForm = { title: '', category: 'היכרות', duration: '15', summary: '', equipment: '', details: '' };

function durationLabel(minutes: number) {
  if (minutes < 60) return `${minutes} דק׳`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const hourText = hours === 1 ? 'שעה' : hours === 2 ? 'שעתיים' : `${hours} שעות`;
  return rest ? `${hourText} ו־${rest} דק׳` : hourText;
}

export function ActivitiesBank() {
  const { currentUser } = useApp();
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const detailsFieldId = useId();

  const [activities, setActivities] = useState<Activity[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // When the list was loaded; "נוספו השבוע" counts back from it (a render
  // must not read the clock).
  const [loadedAt, setLoadedAt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [filter, setFilter] = useState<ActivityCategory | 'all'>('all');
  const [query, setQuery] = useState('');
  const [quickOnly, setQuickOnly] = useState(false);
  const [filesOnly, setFilesOnly] = useState(false);

  const [selected, setSelected] = useState<Activity | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editing, setEditing] = useState<Activity | null>(null);
  const [form, setForm] = useState<ActivityForm>(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Activity | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  // Files picked in the form, uploaded on save; and saved files the form
  // marked for removal, removed on save.
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [removedFileIds, setRemovedFileIds] = useState<string[]>([]);
  const [saveStep, setSaveStep] = useState<string | null>(null);
  // Why a picked file was refused — shown under the picker, where the eye is.
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isCommander = Boolean(currentUser && hasCommanderAccess(currentUser.role, currentUser.permission_level));
  const canManage = (activity: Activity) => Boolean(currentUser && (activity.created_by === currentUser.id || isCommander));

  const loadActivities = async () => {
    setError(null);
    const { data, error: loadError } = await supabase
      .from('activities')
      .select('id,title,category,duration_minutes,summary,equipment,details,created_by,created_by_name,created_at,activity_files(id,storage_path,file_name,mime_type,size_bytes,created_at)')
      .order('created_at', { ascending: false })
      .order('created_at', { referencedTable: 'activity_files', ascending: true })
      .limit(500)
      .returns<Activity[]>();
    if (loadError) {
      logSupabaseError('Activities load failed', loadError);
      setError('לא הצלחנו לטעון את מאגר הפעילויות. נסה לרענן בעוד רגע.');
    } else {
      setActivities(data ?? []);
      setLoadedAt(Date.now());
    }
    setIsLoading(false);
  };

  useEffect(() => {
    if (!currentUser) return;
    void loadActivities();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id]);

  const visible = useMemo(() => {
    const needle = query.trim();
    return activities.filter(activity =>
      (filter === 'all' || activity.category === filter)
      && (!quickOnly || activity.duration_minutes <= QUICK_MINUTES)
      && (!filesOnly || activity.activity_files.length > 0)
      && (!needle || [activity.title, activity.summary, activity.details, activity.equipment, ...activity.activity_files.map(file => file.file_name)].some(text => text?.includes(needle))),
    );
  }, [activities, filter, query, quickOnly, filesOnly]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setNewFiles([]);
    setRemovedFileIds([]);
    setFileProblem(null);
    setFormError(null);
    setSuccess(null);
    setIsFormOpen(true);
  };

  const openEdit = (activity: Activity) => {
    setEditing(activity);
    setForm({
      title: activity.title,
      category: activity.category,
      duration: String(activity.duration_minutes),
      summary: activity.summary ?? '',
      equipment: activity.equipment ?? '',
      details: activity.details ?? '',
    });
    setNewFiles([]);
    setRemovedFileIds([]);
    setFileProblem(null);
    setFormError(null);
    setSuccess(null);
    setSelected(null);
    setIsFormOpen(true);
  };

  const closeForm = () => {
    if (isSaving) return;
    setIsFormOpen(false);
  };

  const handleSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!currentUser || isSaving) return;
    const title = form.title.trim();
    const details = form.details.trim();
    const minutes = Number(form.duration);
    if (title.length < 2) { setFormError('יש לתת לפעילות שם.'); return; }
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 600) { setFormError('משך הפעילות בדקות: בין 1 ל־600.'); return; }
    const keptFiles = editing ? editing.activity_files.filter(file => !removedFileIds.includes(file.id)) : [];
    if (!details && keptFiles.length + newFiles.length === 0) { setFormError('יש לכתוב איך מעבירים את הפעילות, או לצרף קובץ.'); return; }

    const fields = {
      title,
      category: form.category,
      duration_minutes: minutes,
      summary: form.summary.trim() || null,
      equipment: form.equipment.trim() || null,
      details: details || null,
    };

    setIsSaving(true);
    setFormError(null);
    try {
      let activityId: string;
      if (editing) {
        // .select('id'): an update RLS refuses returns no error, only no rows.
        const { data: rows, error: updateError } = await supabase
          .from('activities')
          .update(fields)
          .eq('id', editing.id)
          .select('id');
        if (updateError || !didRowsUpdate(rows)) {
          if (updateError) logSupabaseError('Activity update failed', updateError);
          setFormError('לא הצלחנו לשמור את השינויים. רק מי שהוסיף את הפעילות או מפקד יכולים לערוך אותה.');
          return;
        }
        void createAuditLog(supabase, {
          userId: currentUser.id, userName: currentUser.full_name, userRole: currentUser.role,
          actionType: 'activity_updated', entityType: 'activity', entityId: editing.id,
          previousValue: { title: editing.title, duration_minutes: editing.duration_minutes }, newValue: { title, duration_minutes: minutes },
        });
        activityId = editing.id;
      } else {
        const { data: created, error: insertError } = await supabase
          .from('activities')
          .insert({ ...fields, created_by: currentUser.id })
          .select('id')
          .single<{ id: string }>();
        if (insertError || !created) {
          logSupabaseError('Activity create failed', insertError);
          setFormError('לא הצלחנו לשמור את הפעילות. נסה שוב בעוד רגע.');
          return;
        }
        void createAuditLog(supabase, {
          userId: currentUser.id, userName: currentUser.full_name, userRole: currentUser.role,
          actionType: 'activity_created', entityType: 'activity', entityId: created.id,
          previousValue: null, newValue: { title, category: form.category, duration_minutes: minutes },
        });
        activityId = created.id;
      }

      // The activity is saved; now its files. A file that fails does not undo
      // the activity — the message names it, and editing can try again.
      const failed: string[] = [];
      const storage = supabase.storage.from(ACTIVITY_FILES_BUCKET);

      for (const file of editing ? editing.activity_files.filter(saved => removedFileIds.includes(saved.id)) : []) {
        setSaveStep(`מסיר את "${file.file_name}"…`);
        // The list row first: a file nobody can see is harmless, a listed file
        // that will not download is not.
        const { data: rows, error: rowError } = await supabase.from('activity_files').delete().eq('id', file.id).select('id');
        if (rowError || !didRowsUpdate(rows)) {
          if (rowError) logSupabaseError('Activity file row delete failed', rowError);
          failed.push(file.file_name);
          continue;
        }
        const { error: removeError } = await storage.remove([file.storage_path]);
        if (removeError) logSupabaseError('Activity file remove failed', removeError);
        void createAuditLog(supabase, {
          userId: currentUser.id, userName: currentUser.full_name, userRole: currentUser.role,
          actionType: 'activity_file_removed', entityType: 'activity', entityId: activityId,
          previousValue: { file_name: file.file_name }, newValue: null,
        });
      }

      for (const [index, file] of newFiles.entries()) {
        setSaveStep(newFiles.length > 1 ? `מעלה קובץ ${index + 1} מתוך ${newFiles.length}…` : 'מעלה את הקובץ…');
        const type = activityFileType(file.name);
        if (!type) { failed.push(file.name); continue; }
        const path = activityFilePath(activityId, file.name, crypto.randomUUID());
        const { error: uploadError } = await storage.upload(path, file, { contentType: type.mime, upsert: false });
        if (uploadError) {
          logSupabaseError('Activity file upload failed', uploadError);
          failed.push(file.name);
          continue;
        }
        const { error: rowError } = await supabase.from('activity_files').insert({
          activity_id: activityId,
          storage_path: path,
          file_name: file.name.slice(0, 200),
          mime_type: type.mime,
          size_bytes: file.size,
          created_by: currentUser.id,
        });
        if (rowError) {
          logSupabaseError('Activity file row insert failed', rowError);
          // Do not leave bytes behind that no list points to.
          await storage.remove([path]);
          failed.push(file.name);
          continue;
        }
        void createAuditLog(supabase, {
          userId: currentUser.id, userName: currentUser.full_name, userRole: currentUser.role,
          actionType: 'activity_file_added', entityType: 'activity', entityId: activityId,
          previousValue: null, newValue: { file_name: file.name, size_bytes: file.size },
        });
      }

      setIsFormOpen(false);
      // Reload first: it clears the page's error line.
      await loadActivities();
      if (failed.length) {
        setError(`הפעילות נשמרה, אבל לא הצלחנו לשמור את: ${failed.join(', ')}. אפשר לנסות שוב דרך "ערוך".`);
      } else {
        setSuccess(editing ? 'הפעילות עודכנה.' : 'הפעילות נוספה למאגר.');
      }
    } catch (saveError) {
      logSupabaseError('Activity save threw', saveError);
      setFormError('לא הצלחנו לשמור את הפעילות. נסה שוב בעוד רגע.');
    } finally {
      setIsSaving(false);
      setSaveStep(null);
    }
  };

  const pickFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    // Let the same file be picked again after it was taken off the list.
    event.target.value = '';
    if (!picked.length) return;
    const kept = editing ? editing.activity_files.filter(file => !removedFileIds.includes(file.id)).length : 0;
    const problems: string[] = [];
    const accepted: File[] = [];
    for (const file of picked) {
      const problem = activityFileProblem(file);
      if (problem) problems.push(problem);
      else if (kept + newFiles.length + accepted.length >= MAX_FILES_PER_ACTIVITY) problems.push(`עד ${MAX_FILES_PER_ACTIVITY} קבצים לפעילות.`);
      else accepted.push(file);
    }
    setNewFiles(current => [...current, ...accepted]);
    setFileProblem(problems.length ? [...new Set(problems)].join('\n') : null);
  };

  const downloadFile = async (file: ActivityFile) => {
    if (downloadingId) return;
    setDownloadingId(file.id);
    setError(null);
    try {
      // A link good for a minute, which tells the browser to save the file
      // under the name it was uploaded with.
      const { data, error: linkError } = await supabase.storage
        .from(ACTIVITY_FILES_BUCKET)
        .createSignedUrl(file.storage_path, 60, { download: file.file_name });
      if (linkError || !data?.signedUrl) {
        if (linkError) logSupabaseError('Activity file link failed', linkError);
        setError(`לא הצלחנו להוריד את "${file.file_name}". נסה שוב בעוד רגע.`);
        return;
      }
      const link = document.createElement('a');
      link.href = data.signedUrl;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      setDownloadingId(null);
    }
  };

  const confirmDelete = async () => {
    if (!currentUser || !pendingDelete || isDeleting) return;
    setIsDeleting(true);
    try {
      // The files' bytes first, while the activity still exists — Storage
      // checks the right to remove against it, and refuses a delete from the
      // database side. The list rows go with the activity (on delete cascade).
      const paths = pendingDelete.activity_files.map(file => file.storage_path);
      if (paths.length) {
        const { error: removeError } = await supabase.storage.from(ACTIVITY_FILES_BUCKET).remove(paths);
        if (removeError) logSupabaseError('Activity files remove failed', removeError);
      }
      const { data: rows, error: deleteError } = await supabase
        .from('activities')
        .delete()
        .eq('id', pendingDelete.id)
        .select('id');
      if (deleteError || !didRowsUpdate(rows)) {
        if (deleteError) logSupabaseError('Activity delete failed', deleteError);
        setError('לא הצלחנו למחוק את הפעילות. רק מי שהוסיף אותה או מפקד יכולים למחוק.');
        return;
      }
      void createAuditLog(supabase, {
        userId: currentUser.id, userName: currentUser.full_name, userRole: currentUser.role,
        actionType: 'activity_deleted', entityType: 'activity', entityId: pendingDelete.id,
        previousValue: { title: pendingDelete.title }, newValue: null,
      });
      setSuccess('הפעילות נמחקה מהמאגר.');
      setSelected(null);
      await loadActivities();
    } finally {
      setIsDeleting(false);
      setPendingDelete(null);
    }
  };

  const counts = useMemo(() => {
    const byCategory = new Map<ActivityCategory | 'all', number>([['all', activities.length]]);
    for (const activity of activities) byCategory.set(activity.category, (byCategory.get(activity.category) ?? 0) + 1);
    return byCategory;
  }, [activities]);
  const quickCount = activities.filter(activity => activity.duration_minutes <= QUICK_MINUTES).length;
  const fileCount = activities.reduce((sum, activity) => sum + activity.activity_files.length, 0);
  const weekAgo = loadedAt - 7 * 24 * 60 * 60 * 1000;
  const newThisWeek = activities.filter(activity => new Date(activity.created_at).getTime() >= weekAgo).length;

  const chipClass = (isActive: boolean) => cn(
    'touch-target inline-flex items-center rounded-2xl border px-3 py-2 text-xs font-bold transition active:scale-95',
    isActive
      ? 'border-[var(--action)]/40 bg-[var(--action)]/12 text-[var(--color-action-on-surface)]'
      : 'border-[var(--border-strong)] bg-[var(--tactical-glass)] text-[var(--text-muted-accessible)] hover:border-[var(--action)]/30',
  );

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-4 gap-3 max-sm:gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard label="פעילויות במאגר" value={activities.length} icon={Lightbulb} tone="brand" compact />
        <MetricCard
          label={`עד ${QUICK_MINUTES} דק׳`}
          value={quickCount}
          icon={Timer}
          tone="info"
          onClick={() => setQuickOnly(current => !current)}
          active={quickOnly}
          compact
        />
        <MetricCard
          label="קבצים להורדה"
          value={fileCount}
          icon={Paperclip}
          tone="warning"
          onClick={() => setFilesOnly(current => !current)}
          active={filesOnly}
          compact
        />
        <MetricCard label="נוספו השבוע" value={newThisWeek} icon={Sparkles} tone="success" compact />
      </div>

      <GlassCard className="space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-2" role="group" aria-label="סינון לפי סוג">
            {(['all', ...ACTIVITY_CATEGORIES] as const).map(id => (
              <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)} className={chipClass(filter === id)}>
                {id === 'all' ? 'הכל' : id}
                <span className="mr-2 rounded-full bg-[var(--tactical-glass)] px-2 py-0.5 text-caption text-[var(--text-primary)]">{counts.get(id) ?? 0}</span>
              </button>
            ))}
            {quickOnly && (
              <button type="button" aria-pressed onClick={() => setQuickOnly(false)} className={cn(chipClass(true), 'rounded-full')}>
                <Timer className="ml-1 h-3.5 w-3.5" />
                עד {QUICK_MINUTES} דק׳
                <X className="mr-1.5 h-3.5 w-3.5" aria-label="בטל" />
              </button>
            )}
            {filesOnly && (
              <button type="button" aria-pressed onClick={() => setFilesOnly(false)} className={cn(chipClass(true), 'rounded-full')}>
                <Paperclip className="ml-1 h-3.5 w-3.5" />
                עם קבצים
                <X className="mr-1.5 h-3.5 w-3.5" aria-label="בטל" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <label className="relative min-w-0 flex-1 lg:w-60">
              <span className="sr-only">חיפוש פעילות</span>
              <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted-accessible)]" />
              <input
                type="search"
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder="חיפוש פעילות"
                className="min-h-11 w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--tactical-glass)] pe-3 ps-9 text-sm font-semibold text-[var(--text-primary)] outline-none transition placeholder:text-[var(--text-muted-accessible)] focus-visible:border-[var(--action)] focus-visible:ring-4 focus-visible:ring-[var(--focus-ring)]"
              />
            </label>
            <GlossyButton variant="orange" size="sm" onClick={openCreate}>
              <Plus className="h-4 w-4" />
              פעילות חדשה
            </GlossyButton>
          </div>
        </div>
        <p className="text-xs font-bold text-[var(--text-muted-accessible)]">מציג {visible.length} מתוך {activities.length} פעילויות</p>
      </GlassCard>

      {success && (
        <div role="status" className="rounded-2xl border border-[var(--color-success)]/25 bg-[var(--color-success)]/10 px-4 py-3 text-sm font-bold text-[var(--color-success)]">{success}</div>
      )}
      {error && (
        <div role="alert" className="rounded-2xl border border-[var(--color-danger)]/20 bg-[var(--color-danger)]/10 px-4 py-3 text-sm font-bold text-[var(--color-danger)]">{error}</div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={Lightbulb}
          title={activities.length === 0 ? 'המאגר עוד ריק' : 'לא נמצאה פעילות'}
          description={activities.length === 0 ? 'הוסף את הפעילות הראשונה — משהו קצר שעבד לך עם החיילים.' : 'נסה סוג אחר או חיפוש אחר.'}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {visible.map((activity, index) => {
            const style = CATEGORY_STYLE[activity.category] ?? CATEGORY_STYLE['אחר'];
            const Icon = style.icon;
            return (
              <button
                key={activity.id}
                type="button"
                data-item-id={activity.id}
                onClick={() => setSelected(activity)}
                style={{ '--i': Math.min(index, 12) } as React.CSSProperties}
                className="activity-card tactical-glass-card group flex flex-col gap-4 p-4 text-right sm:p-5"
              >
                <span className="flex items-start gap-3">
                  <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition duration-300 group-hover:scale-105', style.tile)}>
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-semibold leading-snug text-[var(--text-primary)]">{activity.title}</span>
                    <span className="mt-0.5 block text-xs font-bold text-[var(--text-muted-accessible)]">{activity.category}</span>
                  </span>
                  <span className="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--tactical-glass)] px-2.5 text-caption font-bold text-[var(--text-primary)]">
                    <Clock className="h-3.5 w-3.5 text-[var(--color-action-on-surface)]" />
                    {durationLabel(activity.duration_minutes)}
                  </span>
                </span>

                {activity.summary && (
                  <span className="line-clamp-3 text-sm leading-6 text-[var(--text-secondary)]">{activity.summary}</span>
                )}

                {activity.equipment && (
                  <span className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] px-3 py-2.5">
                    <span className="flex items-center gap-1 text-xs font-bold text-[var(--command-subtle)]">
                      <Package className="h-3.5 w-3.5" />
                      ציוד
                    </span>
                    <span className="mt-1 block truncate text-sm font-semibold text-[var(--text-primary)]">{activity.equipment}</span>
                  </span>
                )}

                {activity.activity_files.length > 0 && (
                  <span className="flex flex-wrap items-center gap-1.5">
                    {activity.activity_files.slice(0, 3).map(file => {
                      const fileStyle = FILE_STYLE[kindFromMime(file.mime_type)];
                      const FileIcon = fileStyle.icon;
                      return (
                        <span key={file.id} className="inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--tactical-glass)] pe-2.5 ps-1 text-caption font-bold text-[var(--text-primary)]">
                          <span className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded-full', fileStyle.tile)}><FileIcon className="h-3 w-3" /></span>
                          <span className="truncate">{fileStyle.label}</span>
                        </span>
                      );
                    })}
                    {activity.activity_files.length > 3 && (
                      <span className="text-caption font-bold text-[var(--text-muted-accessible)]">+{activity.activity_files.length - 3}</span>
                    )}
                  </span>
                )}

                <span className="mt-auto flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 text-xs font-bold">
                  <span className="truncate text-[var(--text-muted-accessible)]">{activity.created_by_name ? `נוסף ע״י ${activity.created_by_name}` : 'מאגר הפלוגה'}</span>
                  <span className="inline-flex shrink-0 items-center gap-1 text-[var(--color-action-on-surface)]">
                    {activity.activity_files.length > 0 && !activity.details ? 'להורדה' : 'לפירוט'}
                    <ChevronLeft className="h-4 w-4 transition-transform duration-300 group-hover:-translate-x-1" />
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      <CommandOverlay
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.title ?? ''}
        description={selected?.summary ?? undefined}
        className="command-dialog-wide"
        footer={selected && (
          <>
            {canManage(selected) && (
              <>
                <CommandButton variant="ghost" onClick={() => setPendingDelete(selected)} icon={<Trash2 className="h-4 w-4" />}>מחק</CommandButton>
                <CommandButton variant="subtle" onClick={() => openEdit(selected)} icon={<Pencil className="h-4 w-4" />}>ערוך</CommandButton>
              </>
            )}
            <CommandButton onClick={() => setSelected(null)}>סגור</CommandButton>
          </>
        )}
      >
        {selected && <ActivityDetails activity={selected} onDownload={file => void downloadFile(file)} downloadingId={downloadingId} />}
      </CommandOverlay>

      <CommandOverlay
        open={isFormOpen}
        onClose={closeForm}
        dismissible={!isSaving}
        title={editing ? 'עריכת פעילות' : 'פעילות חדשה'}
        description="משהו שאפשר לקחת ולהעביר למחלקה: כתוב איך מעבירים, או צרף מערך מוכן."
        className="command-dialog-wide"
        footer={
          <>
            <CommandButton variant="ghost" onClick={closeForm} disabled={isSaving}>ביטול</CommandButton>
            <CommandButton type="submit" form="activity-form" loading={isSaving}>{editing ? 'שמור שינויים' : 'שמור פעילות'}</CommandButton>
          </>
        }
      >
        <form id="activity-form" onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div role="alert" className="rounded-2xl border border-[var(--color-danger)]/25 bg-[var(--color-danger)]/10 px-4 py-3 text-sm font-bold text-[var(--color-danger)]">{formError}</div>
          )}
          <CommandInput
            label="שם הפעילות"
            required
            maxLength={120}
            value={form.title}
            onChange={event => setForm(prev => ({ ...prev, title: event.target.value }))}
            placeholder="למשל: שיחת היכרות — החפץ שלי"
            disabled={isSaving}
          />
          <div className="flex flex-col gap-1.5">
            <span className="text-meta font-bold text-[var(--text-primary)]">סוג</span>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5" role="radiogroup" aria-label="סוג">
              {ACTIVITY_CATEGORIES.map(category => {
                const CategoryIcon = CATEGORY_STYLE[category].icon;
                const isPicked = form.category === category;
                return (
                  <button
                    key={category}
                    type="button"
                    role="radio"
                    aria-checked={isPicked}
                    disabled={isSaving}
                    onClick={() => setForm(prev => ({ ...prev, category }))}
                    className={cn(
                      'flex min-h-16 flex-col items-center justify-center gap-1 rounded-2xl border text-xs font-bold transition active:scale-95',
                      isPicked
                        ? 'border-[var(--action)]/40 bg-[var(--action)]/12 text-[var(--color-action-on-surface)]'
                        : 'border-[var(--border-strong)] bg-[var(--tactical-glass)] text-[var(--text-muted-accessible)] hover:border-[var(--action)]/30',
                    )}
                  >
                    <CategoryIcon className="h-5 w-5" />
                    {category}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <CommandInput
              label="כמה זמן (דקות)"
              required
              type="number"
              inputMode="numeric"
              min={1}
              max={600}
              value={form.duration}
              onChange={event => setForm(prev => ({ ...prev, duration: event.target.value }))}
              disabled={isSaving}
            />
            <CommandInput
              label="ציוד"
              maxLength={500}
              value={form.equipment}
              onChange={event => setForm(prev => ({ ...prev, equipment: event.target.value }))}
              placeholder="אין / שמיכה, דף ועט…"
              disabled={isSaving}
            />
          </div>
          <CommandInput
            label="תקציר בשורה אחת"
            maxLength={300}
            value={form.summary}
            onChange={event => setForm(prev => ({ ...prev, summary: event.target.value }))}
            placeholder="מה עושים, במשפט — זה מה שרואים על הכרטיס"
            disabled={isSaving}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor={detailsFieldId} className="text-meta font-bold text-[var(--text-primary)]">
              איך מעבירים
              <span className="font-semibold text-[var(--text-muted-accessible)]"> — או צרף קובץ למטה</span>
            </label>
            <AutoGrowTextarea
              id={detailsFieldId}
              autoList
              rows={7}
              maxLength={6000}
              value={form.details}
              onChange={event => setForm(prev => ({ ...prev, details: event.target.value }))}
              placeholder={'מטרה: …\n\nמהלך:\n1. …\n\nדגשים:\n* …'}
              disabled={isSaving}
              className="w-full min-h-40 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2.5 text-sm leading-relaxed text-[var(--text-primary)] outline-none focus-visible:border-[var(--action)] focus-visible:ring-4 focus-visible:ring-[var(--focus-ring)]"
            />
            <p className="text-caption leading-relaxed text-[var(--text-muted-accessible)]">שורה כמו "מהלך:" פותחת חלק. "1." ממשיך מספור לבד, ו־"* " הופך לרשימה.</p>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-meta font-bold text-[var(--text-primary)]">קבצים מצורפים</span>
              <span className="text-caption font-semibold text-[var(--text-muted-accessible)]">PDF, Word, Excel או תמונה עד 20MB · מצגת עד 10MB</span>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ACTIVITY_FILE_ACCEPT}
              onChange={pickFiles}
              className="sr-only"
              tabIndex={-1}
              aria-hidden
            />
            {(editing?.activity_files.filter(file => !removedFileIds.includes(file.id)).length ?? 0) + newFiles.length > 0 && (
              <ul className="space-y-2">
                {editing?.activity_files.filter(file => !removedFileIds.includes(file.id)).map(file => (
                  <FileRow
                    key={file.id}
                    name={file.file_name}
                    size={file.size_bytes}
                    kind={kindFromMime(file.mime_type)}
                    action={
                      <button type="button" disabled={isSaving} onClick={() => setRemovedFileIds(current => [...current, file.id])} className="touch-target inline-flex items-center justify-center rounded-xl text-[var(--text-muted-accessible)] transition hover:bg-[var(--color-danger)]/10 hover:text-[var(--color-danger)]" aria-label={`הסר את ${file.file_name}`}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    }
                  />
                ))}
                {newFiles.map((file, index) => (
                  <FileRow
                    key={`${file.name}-${index}`}
                    name={file.name}
                    size={file.size}
                    kind={activityFileType(file.name)?.kind ?? 'pdf'}
                    note="יעלה בשמירה"
                    action={
                      <button type="button" disabled={isSaving} onClick={() => setNewFiles(current => current.filter((_, i) => i !== index))} className="touch-target inline-flex items-center justify-center rounded-xl text-[var(--text-muted-accessible)] transition hover:bg-[var(--color-danger)]/10 hover:text-[var(--color-danger)]" aria-label={`הסר את ${file.name}`}>
                        <X className="h-4 w-4" />
                      </button>
                    }
                  />
                ))}
              </ul>
            )}
            <button
              type="button"
              disabled={isSaving}
              onClick={() => fileInputRef.current?.click()}
              className="flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--tactical-glass)] text-sm font-bold text-[var(--color-action-on-surface)] transition hover:border-[var(--action)]/50 hover:bg-[var(--action)]/5 active:scale-[0.99] disabled:opacity-50"
            >
              <Upload className="h-4 w-4" />
              צרף קובץ
            </button>
            {fileProblem && (
              <div role="alert" className="whitespace-pre-line rounded-2xl border border-[var(--color-warning)]/30 bg-[var(--color-warning)]/10 px-4 py-3 text-sm font-bold leading-relaxed text-[var(--text-primary)]">{fileProblem}</div>
            )}
            {saveStep && <p role="status" className="text-xs font-bold text-[var(--color-action-on-surface)]">{saveStep}</p>}
          </div>
        </form>
      </CommandOverlay>

      <CommandConfirmDialog
        open={Boolean(pendingDelete)}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void confirmDelete()}
        title="למחוק את הפעילות?"
        description={pendingDelete ? `"${pendingDelete.title}" תימחק מהמאגר לכולם. אי אפשר לשחזר.` : ''}
        confirmLabel="מחק"
        destructive
        loading={isDeleting}
      />
    </div>
  );
}

/** The opened activity: three facts up top, then the description laid out. */
function ActivityDetails({ activity, onDownload, downloadingId }: { activity: Activity; onDownload: (file: ActivityFile) => void; downloadingId: string | null }) {
  const style = CATEGORY_STYLE[activity.category] ?? CATEGORY_STYLE['אחר'];
  const Icon = style.icon;
  const blocks = activity.details ? parseActivityDetails(activity.details) : [];

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-3">
          <p className="flex items-center gap-1 text-xs font-bold text-[var(--command-subtle)]"><Clock className="h-3.5 w-3.5" />משך</p>
          <p className="mt-1 font-bold text-[var(--text-primary)]">כ־{durationLabel(activity.duration_minutes)}</p>
        </div>
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-3">
          <p className="flex items-center gap-1 text-xs font-bold text-[var(--command-subtle)]"><Icon className="h-3.5 w-3.5" />סוג</p>
          <p className="mt-1 font-bold text-[var(--text-primary)]">{activity.category}</p>
        </div>
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-3">
          <p className="flex items-center gap-1 text-xs font-bold text-[var(--command-subtle)]"><UserRound className="h-3.5 w-3.5" />נוסף ע״י</p>
          <p className="mt-1 truncate font-bold text-[var(--text-primary)]">{activity.created_by_name ?? 'מאגר הפלוגה'}</p>
        </div>
        {activity.equipment && (
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-3 sm:col-span-3">
            <p className="flex items-center gap-1 text-xs font-bold text-[var(--command-subtle)]"><Package className="h-3.5 w-3.5" />ציוד</p>
            <p className="mt-1 font-bold leading-relaxed text-[var(--text-primary)]">{activity.equipment}</p>
          </div>
        )}
      </div>

      {activity.activity_files.length > 0 && (
        <div className="space-y-2">
          <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
            <span className="h-4 w-1 rounded-full bg-[var(--action)]" aria-hidden />
            קבצים להורדה
            <span className="text-xs font-semibold text-[var(--text-muted-accessible)]">{filesLabel(activity.activity_files.length)}</span>
          </h3>
          <ul className="space-y-2">
            {activity.activity_files.map(file => (
              <FileRow
                key={file.id}
                name={file.file_name}
                size={file.size_bytes}
                kind={kindFromMime(file.mime_type)}
                onClick={() => onDownload(file)}
                action={
                  <span className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl bg-[var(--action)]/10 px-3 text-xs font-bold text-[var(--color-action-on-surface)]">
                    {downloadingId === file.id ? <Clock className="h-4 w-4 animate-pulse" /> : <Download className="h-4 w-4" />}
                    הורד
                  </span>
                }
              />
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-3 text-sm leading-7 text-[var(--text-secondary)]">
        {blocks.map((block, blockIndex) => {
          if (block.kind === 'heading') {
            return (
              <h3 key={blockIndex} className="flex items-center gap-2 pt-1 text-sm font-bold text-[var(--text-primary)]">
                <span className="h-4 w-1 rounded-full bg-[var(--action)]" aria-hidden />
                {block.text}
              </h3>
            );
          }
          if (block.kind === 'steps') {
            return (
              <ol key={blockIndex} className="relative space-y-3 before:absolute before:bottom-3 before:right-[13px] before:top-3 before:w-px before:bg-[var(--border-strong)]">
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex} className="relative flex items-start gap-3">
                    <span className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--action)]/35 bg-[var(--surface)] text-xs font-bold text-[var(--color-action-on-surface)]">
                      {itemIndex + 1}
                    </span>
                    <span className="pt-0.5">{item}</span>
                  </li>
                ))}
              </ol>
            );
          }
          if (block.kind === 'bullets') {
            return (
              <ul key={blockIndex} className="space-y-1.5">
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex} className="flex items-start gap-2.5">
                    <span className="mt-[11px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-action-on-surface)]" aria-hidden />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            );
          }
          return <p key={blockIndex}>{block.text}</p>;
        })}
      </div>
    </div>
  );
}

/** One file: its type tile, name and size, and an action on the left. */
function FileRow({ name, size, kind, note, action, onClick }: {
  name: string;
  size: number;
  kind: ActivityFileKind;
  note?: string;
  action: React.ReactNode;
  onClick?: () => void;
}) {
  const style = FILE_STYLE[kind];
  const Icon = style.icon;
  const body = (
    <>
      <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', style.tile)}>
        <Icon className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1 text-right">
        <span className="block truncate text-sm font-semibold text-[var(--text-primary)]" dir="auto">{name}</span>
        <span className="block text-caption font-bold text-[var(--text-muted-accessible)]">
          {style.label} · {fileSizeLabel(size)}{note ? ` · ${note}` : ''}
        </span>
      </span>
      {action}
    </>
  );
  const rowClass = 'flex w-full items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-2.5';
  return (
    <li>
      {onClick ? (
        <button type="button" onClick={onClick} className={cn(rowClass, 'transition hover:border-[var(--action)]/40 active:scale-[0.99]')}>{body}</button>
      ) : (
        <div className={rowClass}>{body}</div>
      )}
    </li>
  );
}
