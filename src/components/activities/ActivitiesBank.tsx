'use client';

import React, { useEffect, useId, useMemo, useState } from 'react';
import { Clock, HeartHandshake, Lightbulb, Pencil, Plus, Search, Shield, Sparkles, Trash2, Users, type LucideIcon } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { SkeletonCard } from '@/components/ui/Skeleton';
import { CommandConfirmDialog, CommandOverlay } from '@/components/ui/CommandDialog';
import { CommandButton } from '@/components/ui/CommandButton';
import { CommandInput, CommandSelect } from '@/components/ui/CommandField';
import { AutoGrowTextarea } from '@/components/ui/AutoGrowTextarea';
import { createAuditLog } from '@/lib/audit';
import { useApp } from '@/lib/context/AppContext';
import { hasCommanderAccess } from '@/lib/permissions';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';
import { logSupabaseError } from '@/lib/supabase/error';
import { didRowsUpdate } from '@/lib/supabase/assertUpdated';
import { cn } from '@/lib/utils';

/**
 * The activities bank (מ״פ, 04.12.2026): short activities a commander can take
 * and run with the platoon without much planning. Anyone adds one; everyone
 * sees all of them; a card opens to the full description. Whoever added an
 * activity, or a commander, can edit or remove it (migration 053).
 */

export const ACTIVITY_CATEGORIES = ['היכרות', 'גיבוש', 'צבאי', 'אחר'] as const;
type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];

type Activity = {
  id: string;
  title: string;
  category: ActivityCategory;
  duration_minutes: number;
  summary: string | null;
  equipment: string | null;
  details: string;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
};

const CATEGORY_STYLE: Record<ActivityCategory, { icon: LucideIcon; tone: string }> = {
  'היכרות': { icon: Users, tone: 'text-[var(--color-info)] bg-[var(--color-info)]/10 border-[var(--color-info)]/20' },
  'גיבוש': { icon: HeartHandshake, tone: 'text-[var(--color-warning)] bg-[var(--color-warning)]/10 border-[var(--color-warning)]/20' },
  'צבאי': { icon: Shield, tone: 'text-[var(--color-action-on-surface)] bg-[var(--action)]/10 border-[var(--action)]/20' },
  'אחר': { icon: Sparkles, tone: 'text-[var(--text-secondary)] bg-[var(--surface-muted)] border-[var(--border-strong)]' },
};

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
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [filter, setFilter] = useState<ActivityCategory | 'all'>('all');
  const [query, setQuery] = useState('');

  const [selected, setSelected] = useState<Activity | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editing, setEditing] = useState<Activity | null>(null);
  const [form, setForm] = useState<ActivityForm>(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Activity | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const isCommander = Boolean(currentUser && hasCommanderAccess(currentUser.role, currentUser.permission_level));
  const canManage = (activity: Activity) => Boolean(currentUser && (activity.created_by === currentUser.id || isCommander));

  const loadActivities = async () => {
    setError(null);
    const { data, error: loadError } = await supabase
      .from('activities')
      .select('id,title,category,duration_minutes,summary,equipment,details,created_by,created_by_name,created_at')
      .order('created_at', { ascending: false })
      .limit(500)
      .returns<Activity[]>();
    if (loadError) {
      logSupabaseError('Activities load failed', loadError);
      setError('לא הצלחנו לטעון את מאגר הפעילויות. נסה לרענן בעוד רגע.');
    } else {
      setActivities(data ?? []);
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
      && (!needle || [activity.title, activity.summary, activity.details, activity.equipment].some(text => text?.includes(needle))),
    );
  }, [activities, filter, query]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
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
      details: activity.details,
    });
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
    if (!details) { setFormError('יש לכתוב איך מעבירים את הפעילות.'); return; }

    const fields = {
      title,
      category: form.category,
      duration_minutes: minutes,
      summary: form.summary.trim() || null,
      equipment: form.equipment.trim() || null,
      details,
    };

    setIsSaving(true);
    setFormError(null);
    try {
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
        setSuccess('הפעילות עודכנה.');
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
        setSuccess('הפעילות נוספה למאגר.');
      }
      setIsFormOpen(false);
      await loadActivities();
    } catch (saveError) {
      logSupabaseError('Activity save threw', saveError);
      setFormError('לא הצלחנו לשמור את הפעילות. נסה שוב בעוד רגע.');
    } finally {
      setIsSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!currentUser || !pendingDelete || isDeleting) return;
    setIsDeleting(true);
    try {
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

  const filters: Array<{ id: ActivityCategory | 'all'; label: string }> = [
    { id: 'all', label: 'הכל' },
    ...ACTIVITY_CATEGORIES.map(category => ({ id: category, label: category })),
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="סינון לפי סוג">
          {filters.map(item => (
            <button
              key={item.id}
              type="button"
              aria-pressed={filter === item.id}
              onClick={() => setFilter(item.id)}
              className={cn(
                'min-h-9 shrink-0 rounded-full border px-4 text-meta font-semibold transition active:scale-95',
                filter === item.id
                  ? 'border-[var(--action)] bg-[var(--action)] text-white'
                  : 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--text-secondary)] hover:border-[var(--action)]',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <label className="relative flex-1 sm:w-56">
            <span className="sr-only">חיפוש פעילות</span>
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted-accessible)]" />
            <input
              type="search"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="חיפוש"
              className="min-h-10 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] pe-3 ps-9 text-sm text-[var(--text-primary)] outline-none focus-visible:border-[var(--action)] focus-visible:ring-4 focus-visible:ring-[var(--focus-ring)]"
            />
          </label>
          <CommandButton onClick={openCreate} icon={<Plus className="h-4 w-4" />}>הוסף פעילות</CommandButton>
        </div>
      </div>

      {success && (
        <div role="status" className="rounded-2xl border border-[var(--color-success)]/25 bg-[var(--color-success)]/10 px-4 py-3 text-sm font-bold text-[var(--color-success)]">{success}</div>
      )}
      {error && (
        <div role="alert" className="rounded-2xl border border-[var(--color-danger)]/20 bg-[var(--color-danger)]/10 px-4 py-3 text-sm font-bold text-[var(--color-danger)]">{error}</div>
      )}

      {isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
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
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map(activity => {
            const style = CATEGORY_STYLE[activity.category] ?? CATEGORY_STYLE['אחר'];
            const Icon = style.icon;
            return (
              <button
                key={activity.id}
                type="button"
                data-item-id={activity.id}
                onClick={() => setSelected(activity)}
                className="activity-card group flex flex-col gap-3 rounded-[var(--radius-xl)] border border-[var(--border-subtle)] bg-[var(--surface)] p-4 text-right shadow-[var(--shadow-xs)] transition duration-200 hover:-translate-y-0.5 hover:border-[var(--action)]/40 hover:shadow-[var(--shadow-md)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--focus-ring)] active:scale-[0.98]"
              >
                <span className="flex items-center justify-between gap-2">
                  <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-caption font-semibold', style.tone)}>
                    <Icon className="h-3.5 w-3.5" />
                    {activity.category}
                  </span>
                  <span className="inline-flex items-center gap-1 text-caption font-semibold text-[var(--text-muted-accessible)]">
                    <Clock className="h-3.5 w-3.5" />
                    {durationLabel(activity.duration_minutes)}
                  </span>
                </span>
                <span className="text-base font-semibold text-[var(--text-primary)]">{activity.title}</span>
                {activity.summary && (
                  <span className="line-clamp-3 text-sm leading-relaxed text-[var(--text-secondary)]">{activity.summary}</span>
                )}
                {activity.created_by_name && (
                  <span className="mt-auto text-caption text-[var(--text-muted-accessible)]">נוסף ע״י {activity.created_by_name}</span>
                )}
              </button>
            );
          })}
        </div>
      )}

      <CommandOverlay
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.title ?? ''}
        description={selected ? `${selected.category} · כ־${durationLabel(selected.duration_minutes)}` : undefined}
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
        {selected && (
          <div className="space-y-4 text-sm leading-relaxed text-[var(--text-secondary)]">
            {selected.summary && <p className="text-base text-[var(--text-primary)]">{selected.summary}</p>}
            {selected.equipment && (
              <section>
                <h3 className="mb-1 text-meta font-semibold text-[var(--text-primary)]">ציוד</h3>
                <p>{selected.equipment}</p>
              </section>
            )}
            <section>
              <h3 className="mb-1 text-meta font-semibold text-[var(--text-primary)]">איך מעבירים</h3>
              <p className="whitespace-pre-line">{selected.details}</p>
            </section>
            {selected.created_by_name && (
              <p className="text-caption text-[var(--text-muted-accessible)]">נוסף ע״י {selected.created_by_name}</p>
            )}
          </div>
        )}
      </CommandOverlay>

      <CommandOverlay
        open={isFormOpen}
        onClose={closeForm}
        dismissible={!isSaving}
        title={editing ? 'עריכת פעילות' : 'פעילות חדשה'}
        description="משהו קצר שאפשר לקחת ולהעביר למחלקה בלי הרבה תכנון."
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
          <div className="grid grid-cols-2 gap-3">
            <CommandSelect
              label="סוג"
              value={form.category}
              onChange={event => setForm(prev => ({ ...prev, category: event.target.value as ActivityCategory }))}
              disabled={isSaving}
            >
              {ACTIVITY_CATEGORIES.map(category => <option key={category} value={category}>{category}</option>)}
            </CommandSelect>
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
          </div>
          <CommandInput
            label="תקציר בשורה אחת"
            maxLength={300}
            value={form.summary}
            onChange={event => setForm(prev => ({ ...prev, summary: event.target.value }))}
            placeholder="מה עושים, במשפט — זה מה שרואים על הכרטיס"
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
          <div className="flex flex-col gap-1.5">
            <label htmlFor={detailsFieldId} className="text-meta font-bold text-[var(--text-primary)]">
              איך מעבירים
              <span className="text-[var(--color-danger)]" aria-hidden> *</span>
            </label>
            <AutoGrowTextarea
              id={detailsFieldId}
              autoList
              rows={6}
              required
              maxLength={6000}
              value={form.details}
              onChange={event => setForm(prev => ({ ...prev, details: event.target.value }))}
              placeholder={'מטרה: …\n\nמהלך:\n1. …'}
              disabled={isSaving}
              className="w-full min-h-36 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2.5 text-sm leading-relaxed text-[var(--text-primary)] outline-none focus-visible:border-[var(--action)] focus-visible:ring-4 focus-visible:ring-[var(--focus-ring)]"
            />
            <p className="text-caption text-[var(--text-muted-accessible)]">"1." או "* " בתחילת שורה ממשיכים רשימה לבד.</p>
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
