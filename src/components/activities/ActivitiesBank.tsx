'use client';

import React, { useEffect, useId, useMemo, useState } from 'react';
import { ChevronLeft, Clock, HeartHandshake, Lightbulb, Package, Pencil, Plus, Search, Shield, Sparkles, Timer, Trash2, UserRound, Users, X, type LucideIcon } from 'lucide-react';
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

// The tinted icon tile is the same one the mentoring and dashboard cards use.
const CATEGORY_STYLE: Record<ActivityCategory, { icon: LucideIcon; tile: string }> = {
  'היכרות': { icon: Users, tile: 'text-[var(--color-info)] bg-[var(--color-info)]/10' },
  'גיבוש': { icon: HeartHandshake, tile: 'text-[var(--color-warning)] bg-[var(--color-warning)]/10' },
  'צבאי': { icon: Shield, tile: 'text-[var(--color-action-on-surface)] bg-[var(--brand)]/10' },
  'אחר': { icon: Sparkles, tile: 'text-[var(--text-secondary)] bg-[var(--surface-muted)]' },
};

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
      && (!needle || [activity.title, activity.summary, activity.details, activity.equipment].some(text => text?.includes(needle))),
    );
  }, [activities, filter, query, quickOnly]);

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

  const counts = useMemo(() => {
    const byCategory = new Map<ActivityCategory | 'all', number>([['all', activities.length]]);
    for (const activity of activities) byCategory.set(activity.category, (byCategory.get(activity.category) ?? 0) + 1);
    return byCategory;
  }, [activities]);
  const quickCount = activities.filter(activity => activity.duration_minutes <= QUICK_MINUTES).length;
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
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <MetricCard label="פעילויות במאגר" value={activities.length} icon={Lightbulb} tone="brand" />
        <MetricCard
          label={`קצרות — עד ${QUICK_MINUTES} דק׳`}
          value={quickCount}
          icon={Timer}
          tone="info"
          onClick={() => setQuickOnly(current => !current)}
          active={quickOnly}
        />
        <div className="col-span-2 lg:col-span-1">
          <MetricCard label="נוספו השבוע" value={newThisWeek} icon={Sparkles} tone="success" />
        </div>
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
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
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
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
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

                <span className="mt-auto flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 text-xs font-bold">
                  <span className="truncate text-[var(--text-muted-accessible)]">{activity.created_by_name ? `נוסף ע״י ${activity.created_by_name}` : 'מאגר הפלוגה'}</span>
                  <span className="inline-flex shrink-0 items-center gap-1 text-[var(--color-action-on-surface)]">
                    לפירוט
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
        {selected && <ActivityDetails activity={selected} />}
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
          <div className="flex flex-col gap-1.5">
            <span className="text-meta font-bold text-[var(--text-primary)]">סוג</span>
            <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="סוג">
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
              <span className="text-[var(--color-danger)]" aria-hidden> *</span>
            </label>
            <AutoGrowTextarea
              id={detailsFieldId}
              autoList
              rows={7}
              required
              maxLength={6000}
              value={form.details}
              onChange={event => setForm(prev => ({ ...prev, details: event.target.value }))}
              placeholder={'מטרה: …\n\nמהלך:\n1. …\n\nדגשים:\n* …'}
              disabled={isSaving}
              className="w-full min-h-40 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2.5 text-sm leading-relaxed text-[var(--text-primary)] outline-none focus-visible:border-[var(--action)] focus-visible:ring-4 focus-visible:ring-[var(--focus-ring)]"
            />
            <p className="text-caption leading-relaxed text-[var(--text-muted-accessible)]">שורה כמו "מהלך:" פותחת חלק. "1." ממשיך מספור לבד, ו־"* " הופך לרשימה.</p>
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
function ActivityDetails({ activity }: { activity: Activity }) {
  const style = CATEGORY_STYLE[activity.category] ?? CATEGORY_STYLE['אחר'];
  const Icon = style.icon;
  const blocks = parseActivityDetails(activity.details);

  return (
    <div className="space-y-5">
      <div className="grid gap-3 text-sm sm:grid-cols-3">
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
