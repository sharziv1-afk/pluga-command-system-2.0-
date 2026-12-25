'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  Clock3,
  Download,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { CommandConfirmDialog, CommandOverlay } from '@/components/ui/CommandDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { GlassCard } from '@/components/ui/GlassCard';
import { GlossyButton } from '@/components/ui/GlossyButton';
import { SkeletonCard } from '@/components/ui/Skeleton';
import { eventStatusLabels as statusLabels, requestStatusLabels, taskStatusLabels, type RequestStatusCode, type TaskStatusCode } from '@/lib/statusLabels';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { createAuditLog } from '@/lib/audit';
import { copyTextToClipboard } from '@/lib/clipboard';
import { useApp } from '@/lib/context/AppContext';
import { getPermissionLevelForRole, hasCompanyWideUiAccess } from '@/lib/permissions';
import { getScheduleDisplayStatus } from '@/lib/schedule';
import { buildGoogleCalendarUrl, buildIcsCalendar, isUpcomingForCalendar, type CalendarEntry } from '@/lib/calendarExport';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';
import { logSupabaseError } from '@/lib/supabase/error';
import { LIST_FETCH_LIMIT, TRUNCATION_NOTICE, isTruncated } from '@/lib/queryLimits';
import { didRowsUpdate } from '@/lib/supabase/assertUpdated';
import { sortByCompanyHierarchy } from '@/lib/roleOrder';
import type { DbEvent } from '@/lib/types';
import { addDaysToDateKey, dateFromKey, formatDateTime, formatTime, getJerusalemDateKey } from '@/lib/datetime';
import { toDbProfile } from '@/lib/dbProfile';
import { SearchParamsWatcher, uuidParam } from '@/lib/notifications/focus';
import { writeFailureMessage } from '@/lib/offline/writeErrors';
import { EventAudienceField, type EventAudience } from '@/components/schedule/EventAudienceField';

type EventType = DbEvent['event_type'];
type EventStatus = DbEvent['status'];
type ScheduleTab = 'today' | 'tomorrow' | 'week' | 'all';


type EventUser = {
  id: string;
  name: string | null;
  email: string;
  role: string;
  unit_id: string | null;
  units?: { name: string } | null;
};

type EventView = DbEvent & {
  creatorName: string | null;
  responsibleName: string | null;
  unitName: string | null;
};

type EventTaskView = {
  id: string;
  title: string;
  status: string;
};

type EventRequestView = {
  id: string;
  title: string;
  status: string;
  request_type: string | null;
};

const eventTypes: EventType[] = ['training', 'lesson', 'talk', 'logistics', 'meeting', 'inspection', 'operation', 'admin', 'other'];
const eventStatuses: EventStatus[] = ['scheduled', 'in_progress', 'completed', 'cancelled'];

const tabs: { id: ScheduleTab; label: string }[] = [
  { id: 'today', label: 'היום' },
  { id: 'tomorrow', label: 'מחר' },
  { id: 'week', label: 'השבוע' },
  { id: 'all', label: 'הקרובים' },
];

const EVENT_EDIT_FORM_ID = 'schedule-event-edit-form';

const eventTypeLabels: Record<EventType, string> = {
  training: 'אימון',
  // מ״פ, 05.12.2026 (migration 054).
  lesson: 'שיעור',
  // מ״פ, 05.12.2026 (migration 055).
  talk: 'שיחה',
  logistics: 'לוגיסטיקה',
  meeting: 'ישיבה',
  inspection: 'ביקורת',
  operation: 'מבצע',
  admin: 'מנהלה',
  other: 'אחר',
};




const eventTypeStyles: Record<EventType, string> = {
  training: 'border-[var(--color-success)]/25 bg-[var(--color-success)]/10 text-[var(--color-success)]',
  lesson: 'border-[var(--color-teal)]/25 bg-[var(--color-teal)]/10 text-[var(--color-teal)]',
  talk: 'border-[var(--color-warning)]/25 bg-[var(--color-warning)]/10 text-[var(--color-warning)]',
  logistics: 'border-[var(--color-info)]/25 bg-[var(--color-info)]/10 text-[var(--color-info)]',
  meeting: 'border-purple-500/20 bg-purple-500/10 text-purple-700',
  inspection: 'border-[var(--brand)]/25 bg-[var(--brand)]/10 text-[var(--color-action-on-surface)]',
  operation: 'border-[var(--color-danger)]/25 bg-[var(--color-danger)]/10 text-[var(--color-danger)]',
  admin: 'border-[var(--border-strong)] bg-[var(--surface-muted)] text-[var(--text-primary)]',
  other: 'border-[var(--border-strong)] bg-[var(--surface-muted)] text-[var(--text-muted-accessible)]',
};

function getUserDisplayName(user: Pick<EventUser, 'name' | 'email'>) {
  return user.name || user.email;
}

function formatDateTimeLocalInput(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';

  const offsetDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return offsetDate.toISOString().slice(0, 16);
}

function formatDateLabel(value: string) {
  return new Date(value).toLocaleDateString('he-IL', {
    timeZone: 'Asia/Jerusalem',
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
  });
}

function formatShortDateFromKey(dateKey: string) {
  return dateFromKey(dateKey).toLocaleDateString('he-IL', {
    timeZone: 'Asia/Jerusalem',
    day: '2-digit',
    month: '2-digit',
  });
}

function formatWeekdayFromKey(dateKey: string) {
  return dateFromKey(dateKey).toLocaleDateString('he-IL', {
    timeZone: 'Asia/Jerusalem',
    weekday: 'short',
  });
}

function getTimelineHour(value: string) {
  return new Date(value).toLocaleTimeString('he-IL', {
    timeZone: 'Asia/Jerusalem',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// `offset` moves the day and week views by whole days from today: the arrows
// step one day in "היום" / "מחר" and seven in "השבוע" (28.10.2026 — until then
// those views were pinned to today and later days were reachable only in the last tab).
function getWeekDateKeys(offset = 0) {
  const startKey = addDaysToDateKey(getJerusalemDateKey(new Date()), offset);
  return Array.from({ length: 7 }, (_, index) => addDaysToDateKey(startKey, index));
}

function getTabDayKey(tab: 'today' | 'tomorrow', offset = 0) {
  return addDaysToDateKey(getJerusalemDateKey(new Date()), (tab === 'tomorrow' ? 1 : 0) + offset);
}

function getTabStep(tab: ScheduleTab) {
  return tab === 'week' ? 7 : 1;
}

function isEventVisibleInDefaultSchedule(event: DbEvent) {
  const now = new Date();
  const eventEnd = event.ends_at ? new Date(event.ends_at) : new Date(event.starts_at);
  const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  return eventEnd >= cutoff;
}

function filterEventByTab(event: EventView, tab: ScheduleTab, offset = 0) {
  if (tab === 'all') return true;

  const eventKey = getJerusalemDateKey(event.starts_at);
  if (tab === 'week') return getWeekDateKeys(offset).includes(eventKey);
  return eventKey === getTabDayKey(tab, offset);
}

export default function SchedulePage() {
  const { currentUser, isLoading: isContextLoading, refreshProfile } = useApp();
  const [events, setEvents] = useState<EventView[]>([]);
  const [eventsTruncated, setEventsTruncated] = useState(false);
  const [responsibleUsers, setResponsibleUsers] = useState<EventUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeletingEvent, setIsDeletingEvent] = useState(false);
  const [eventPendingDelete, setEventPendingDelete] = useState<EventView | null>(null);
  const [updatingEventId, setUpdatingEventId] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<EventView | null>(null);
  const [editingEvent, setEditingEvent] = useState<EventView | null>(null);
  const [isEditEventSubmitting, setIsEditEventSubmitting] = useState(false);
  const [editEventError, setEditEventError] = useState<string | null>(null);
  const [eventTasks, setEventTasks] = useState<EventTaskView[]>([]);
  const [isEventTasksLoading, setIsEventTasksLoading] = useState(false);
  const [eventRequests, setEventRequests] = useState<EventRequestView[]>([]);
  const [isEventRequestsLoading, setIsEventRequestsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ScheduleTab>('today');
  const [dayOffset, setDayOffset] = useState(0);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [eventType, setEventType] = useState<EventType>('other');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [location, setLocation] = useState('');
  const [responsibleUserId, setResponsibleUserId] = useState('none');
  const [notifyAudience, setNotifyAudience] = useState<EventAudience>('none');
  const [notifyUserIds, setNotifyUserIds] = useState<string[]>([]);
  const [editEventTitle, setEditEventTitle] = useState('');
  const [editEventDescription, setEditEventDescription] = useState('');
  const [editEventType, setEditEventType] = useState<EventType>('other');
  const [editStartsAt, setEditStartsAt] = useState('');
  const [editEndsAt, setEditEndsAt] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editResponsibleUserId, setEditResponsibleUserId] = useState('none');
  const [editNotifyAudience, setEditNotifyAudience] = useState<EventAudience>('none');
  const [editNotifyUserIds, setEditNotifyUserIds] = useState<string[]>([]);

  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const dbProfile = useMemo(() => toDbProfile(currentUser), [currentUser]);
  const profilePermissionLevel = dbProfile?.permission_level ?? getPermissionLevelForRole(currentUser?.role ?? '');
  const canSeeAll = Boolean(currentUser && hasCompanyWideUiAccess(dbProfile?.role ?? currentUser.role, profilePermissionLevel));
  // ponytail: one page-wide write lock; split by event only if concurrent edits become necessary.
  const isEventWritePending = isSubmitting || isEditEventSubmitting || Boolean(updatingEventId) || isDeletingEvent;

  const loadEvents = async () => {
    if (!currentUser) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const profileData = dbProfile;
      if (!profileData) {
        setError('לא נמצא פרופיל משתמש. יש להתחבר מחדש.');
        return;
      }

      const canAssign = hasCompanyWideUiAccess(profileData.role, profileData.permission_level);
      const fallbackResponsibility: EventUser[] = [{
        id: profileData.id,
        name: profileData.name,
        email: profileData.email ?? currentUser.email,
        role: profileData.role,
        unit_id: profileData.unit_id,
        units: profileData.units,
      }];

      // Round 1: events and the responsibility-users list don't depend on each other.
      const [{ data: eventData, error: eventsError }, responsibleUsersResult] = await Promise.all([
        supabase
          .from('events')
          .select('id,title,description,event_type,starts_at,ends_at,location,unit_id,created_by,responsible_user_id,status,metadata,notify_audience,notify_user_ids,created_at,updated_at')
          // Descending — see the matching comment in dashboard/page.tsx.
          // Ascending + a fixed cap silently drops today's/upcoming events
          // once the table outgrows the cap, favoring the oldest rows ever
          // created instead of the ones actually relevant to look at now.
          .order('starts_at', { ascending: false })
          .limit(LIST_FETCH_LIMIT)
          .returns<DbEvent[]>(),
        canAssign
          ? supabase
              .from('users')
              .select('id,name,email,role,unit_id')
              .eq('status', 'active')
              .eq('role_approval_status', 'approved')
              .order('name', { ascending: true })
              .returns<EventUser[]>()
          : Promise.resolve({ data: null as EventUser[] | null, error: null }),
      ]);

      if (eventsError) {
        logSupabaseError('Events load failed', eventsError);
        setError('לא ניתן לטעון את הלו״ז כרגע. נסה לרענן את הדף בעוד רגע.');
        return;
      }

      if (canAssign && responsibleUsersResult.error) {
        logSupabaseError('Event responsible users load failed', responsibleUsersResult.error);
      }
      const usersForResponsibility = responsibleUsersResult.data ?? fallbackResponsibility;
      const dedupedUsers = Array.from(new Map(usersForResponsibility.map(user => [user.id, user])).values());
      setResponsibleUsers(sortByCompanyHierarchy(dedupedUsers));

      const rawEvents = eventData ?? [];
      const userIds = [
        ...new Set(
          rawEvents.flatMap(event => [event.created_by, event.responsible_user_id]).filter((id): id is string => Boolean(id)),
        ),
      ];
      const unitIds = [...new Set(rawEvents.map(event => event.unit_id).filter((id): id is string => Boolean(id)))];

      // Round 2: keyed off rawEvents' ids, but independent of each other.
      const [{ data: usersData }, { data: unitsData }] = await Promise.all([
        userIds.length > 0
          ? supabase.from('users').select('id,name,email').in('id', userIds).returns<Array<Pick<EventUser, 'id' | 'name' | 'email'>>>()
          : Promise.resolve({ data: [] as Array<Pick<EventUser, 'id' | 'name' | 'email'>> }),
        unitIds.length > 0
          ? supabase.from('units').select('id,name').in('id', unitIds).returns<Array<{ id: string; name: string }>>()
          : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
      ]);

      const userNames: Record<string, string> = {};
      for (const user of usersData ?? []) userNames[user.id] = getUserDisplayName(user);

      const unitNames: Record<string, string> = {};
      for (const unit of unitsData ?? []) unitNames[unit.id] = unit.name;

      setEventsTruncated(isTruncated(rawEvents));
      setEvents(rawEvents.map(event => ({
        ...event,
        creatorName: event.created_by ? (userNames[event.created_by] ?? null) : null,
        responsibleName: event.responsible_user_id ? (userNames[event.responsible_user_id] ?? null) : null,
        unitName: event.unit_id ? (unitNames[event.unit_id] ?? null) : null,
      })));
    } catch (loadError) {
      logSupabaseError('Schedule load failed unexpectedly', loadError);
      setError('לא ניתן לטעון את המופעים כרגע. נסה לרענן את הדף בעוד רגע.');
    } finally {
      setIsLoading(false);
    }
  };

  // A notification opens the event's day and the event itself:
  // /schedule?date=YYYY-MM-DD&item=<event id> (notifications stages 2 and 4).
  const [focusEventId, setFocusEventId] = useState<string | null>(null);
  const onSearchParams = (params: URLSearchParams) => {
    setFocusEventId(uuidParam(params, 'item'));
    const dateParam = params.get('date');
    if (!dateParam || !/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) return;
    const offset = Math.round((Date.parse(`${dateParam}T00:00:00Z`) - Date.parse(`${getJerusalemDateKey(new Date())}T00:00:00Z`)) / 86_400_000);
    if (!Number.isFinite(offset)) return;
    setActiveTab('today');
    setDayOffset(offset);
  };

  useEffect(() => {
    if (!focusEventId || isLoading) return;
    const event = events.find(item => item.id === focusEventId);
    if (!event) return;
    setSelectedEvent(event);
    setFocusEventId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusEventId, isLoading]);

  useEffect(() => {
    if (!isContextLoading) void loadEvents();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isContextLoading, currentUser]);

  useEffect(() => {
    let isMounted = true;

    const loadEventTasks = async () => {
      if (!selectedEvent) {
        setEventTasks([]);
        setIsEventTasksLoading(false);
        return;
      }

      setIsEventTasksLoading(true);
      try {
        const { data, error: tasksError } = await supabase
          .from('tasks')
          .select('id,title,status')
          .eq('event_id', selectedEvent.id)
          .returns<EventTaskView[]>();

        if (tasksError) throw tasksError;
        if (!isMounted) return;
        setEventTasks(data ?? []);
      } catch (tasksError) {
        logSupabaseError('Event linked tasks load failed', tasksError);
        if (isMounted) setEventTasks([]);
      } finally {
        if (isMounted) setIsEventTasksLoading(false);
      }
    };

    void loadEventTasks();

    return () => {
      isMounted = false;
    };
  }, [selectedEvent, supabase]);

  useEffect(() => {
    let isMounted = true;

    const loadEventRequests = async () => {
      if (!selectedEvent) {
        setEventRequests([]);
        setIsEventRequestsLoading(false);
        return;
      }

      setIsEventRequestsLoading(true);
      try {
        const { data, error: requestsError } = await supabase
          .from('requests')
          .select('id,title,status,request_type')
          .eq('event_id', selectedEvent.id)
          .returns<EventRequestView[]>();

        if (requestsError) throw requestsError;
        if (!isMounted) return;
        setEventRequests(data ?? []);
      } catch (requestsError) {
        logSupabaseError('Event linked requests load failed', requestsError);
        if (isMounted) setEventRequests([]);
      } finally {
        if (isMounted) setIsEventRequestsLoading(false);
      }
    };

    void loadEventRequests();

    return () => {
      isMounted = false;
    };
  }, [selectedEvent, supabase]);

  const defaultVisibleEvents = useMemo(
    () => events.filter(isEventVisibleInDefaultSchedule),
    [events],
  );

  // A day or week view shows every event of its days, so stepping back to an
  // earlier day still shows it; only "הקרובים" hides what ended over a day ago.
  const visibleEvents = useMemo(
    () => activeTab === 'all'
      ? defaultVisibleEvents
      : events.filter(event => filterEventByTab(event, activeTab, dayOffset)),
    [activeTab, dayOffset, defaultVisibleEvents, events],
  );

  const tabCounts = useMemo(() => {
    const counts: Partial<Record<ScheduleTab, number>> = {};
    for (const tab of tabs) counts[tab.id] = defaultVisibleEvents.filter(event => filterEventByTab(event, tab.id)).length;
    return counts;
  }, [defaultVisibleEvents]);

  const todayCount = tabCounts.today ?? 0;
  const tomorrowCount = tabCounts.tomorrow ?? 0;
  const weekCount = tabCounts.week ?? 0;
  const allCount = tabCounts.all ?? defaultVisibleEvents.length;
  const lastEventStart = events.reduce((latest, event) => (event.starts_at > latest ? event.starts_at : latest), '');
  // Not memoised: the answer depends on the clock, not only on `events`.
  const upcomingCalendarCount = events.filter(event => isUpcomingForCalendar(event)).length;

  const groupedEvents = useMemo(() => {
    const dayGroups = new Map<string, EventView[]>();

    // Events load newest-first (see the fetch above), so without this the list
    // read bottom-up: on a phone the nearest event sat at the end of the page.
    // Display order is chronological — nearest day, and earliest hour, first.
    const chronological = [...visibleEvents].sort(
      (a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime(),
    );

    for (const event of chronological) {
      const dayKey = getJerusalemDateKey(event.starts_at);
      const dayItems = dayGroups.get(dayKey) ?? [];
      dayItems.push(event);
      dayGroups.set(dayKey, dayItems);
    }

    return Array.from(dayGroups.entries()).map(([dayKey, dayEvents]) => {
      const hourGroups = new Map<string, EventView[]>();
      for (const event of dayEvents) {
        const hourKey = getTimelineHour(event.starts_at);
        const hourItems = hourGroups.get(hourKey) ?? [];
        hourItems.push(event);
        hourGroups.set(hourKey, hourItems);
      }

      return {
        dayKey,
        dayLabel: formatDateLabel(dayEvents[0].starts_at),
        hourGroups: Array.from(hourGroups.entries()).map(([hour, hourEvents]) => ({
          hour,
          events: hourEvents,
        })),
      };
    });
  }, [visibleEvents]);

  const weekColumns = useMemo(() => (
    getWeekDateKeys(dayOffset).map(dateKey => ({
      dateKey,
      dayLabel: formatWeekdayFromKey(dateKey),
      dateLabel: formatShortDateFromKey(dateKey),
      events: events
        .filter(event => getJerusalemDateKey(event.starts_at) === dateKey)
        .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime()),
    }))
  ), [dayOffset, events]);

  const navigationLabel = activeTab === 'week'
    ? `${formatShortDateFromKey(getWeekDateKeys(dayOffset)[0])} – ${formatShortDateFromKey(getWeekDateKeys(dayOffset)[6])}`
    : activeTab === 'all'
      ? ''
      : `${formatWeekdayFromKey(getTabDayKey(activeTab, dayOffset))}, ${formatShortDateFromKey(getTabDayKey(activeTab, dayOffset))}`;
  const stepLabel = activeTab === 'week' ? 'שבוע' : 'יום';

  const resetForm = () => {
    setTitle('');
    setDescription('');
    setEventType('other');
    setStartsAt('');
    setEndsAt('');
    setLocation('');
    setResponsibleUserId('none');
    setNotifyAudience('none');
    setNotifyUserIds([]);
  };

  const resolveUnitId = async () => dbProfile?.unit_id ?? null;

  const handleCreateEvent = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isEventWritePending) return;
    if (!currentUser || !dbProfile) {
      setError('לא נמצא פרופיל משתמש. יש להתחבר מחדש.');
      return;
    }

    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('יש להזין כותרת למופע.');
      return;
    }

    if (!startsAt) {
      setError('יש לבחור זמן התחלה.');
      return;
    }

    const startsAtIso = new Date(startsAt).toISOString();
    const endsAtIso = endsAt ? new Date(endsAt).toISOString() : null;

    if (endsAtIso && new Date(endsAtIso) <= new Date(startsAtIso)) {
      setError('שעת סיום חייבת להיות אחרי שעת ההתחלה.');
      return;
    }

    if (notifyAudience === 'custom' && notifyUserIds.length === 0) {
      setError('יש לבחור לפחות אדם אחד שיקבל התראה.');
      return;
    }

    setIsSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
    const unitId = await resolveUnitId();
    const { data: createdEvent, error: insertError } = await supabase.from('events').insert({
      title: cleanTitle,
      description: description.trim() || null,
      event_type: eventType,
      starts_at: startsAtIso,
      ends_at: endsAtIso,
      location: location.trim() || null,
      unit_id: unitId,
      created_by: dbProfile.id,
      responsible_user_id: responsibleUserId === 'none' ? null : responsibleUserId,
      status: 'scheduled',
      metadata: {},
      notify_audience: notifyAudience,
      notify_user_ids: notifyAudience === 'custom' ? notifyUserIds : [],
    })
      .select('id,title,event_type,starts_at,status')
      .single<Pick<DbEvent, 'id' | 'title' | 'event_type' | 'starts_at' | 'status'>>();

    if (insertError || !createdEvent) {
      if (insertError) logSupabaseError('Event create failed', insertError);
      setError(writeFailureMessage('לא הצלחנו ליצור את המופע. בדוק שיש לך הרשאה לפעולה זו ונסה שוב.'));
      return;
    }

    void createAuditLog(supabase, {
      userId: dbProfile.id,
      userName: dbProfile.name,
      userRole: dbProfile.role,
      actionType: 'event_created',
      entityType: 'event',
      entityId: createdEvent.id,
      previousValue: null,
      newValue: {
        title: createdEvent.title,
        event_type: createdEvent.event_type,
        starts_at: createdEvent.starts_at,
        status: createdEvent.status,
      },
    });

    resetForm();
    setIsFormOpen(false);
    setSuccess('המופע נוצר ונשמר בלו"ז.');
    await loadEvents();
    } catch (createError) {
      logSupabaseError('Event create failed unexpectedly', createError);
      setError(writeFailureMessage('לא הצלחנו ליצור את המופע. נסה שוב בעוד רגע.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const canUpdateEventStatus = (event: EventView) => {
    if (!dbProfile) return false;
    return canSeeAll || event.created_by === dbProfile.id;
  };

  const canEditEvent = (event: EventView) =>
    Boolean(dbProfile && (canSeeAll || event.created_by === dbProfile.id));

  const canDeleteEvent = (event: EventView) => {
    if (!dbProfile) return false;
    const isClosed = ['completed', 'cancelled'].includes(event.status);
    if (!isClosed) return false;
    return canSeeAll || event.created_by === dbProfile.id;
  };

  const openEditEvent = (event: EventView) => {
    if (isEventWritePending || !canEditEvent(event)) return;

    setSelectedEvent(null);
    setEditingEvent(event);
    setEditEventTitle(event.title);
    setEditEventDescription(event.description ?? '');
    setEditEventType(event.event_type);
    setEditStartsAt(formatDateTimeLocalInput(event.starts_at));
    setEditEndsAt(formatDateTimeLocalInput(event.ends_at));
    setEditLocation(event.location ?? '');
    setEditResponsibleUserId(event.responsible_user_id ?? 'none');
    setEditNotifyAudience(event.notify_audience ?? 'none');
    setEditNotifyUserIds(event.notify_user_ids ?? []);
    setEditEventError(null);
    setError(null);
    setSuccess(null);
  };

  const closeEditEvent = () => {
    if (isEditEventSubmitting) return;
    setEditingEvent(null);
    setEditEventError(null);
  };

  const handleEditEvent = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!dbProfile || isEventWritePending || !editingEvent || !canEditEvent(editingEvent)) return;

    const cleanTitle = editEventTitle.trim();
    const cleanDescription = editEventDescription.trim();
    const cleanLocation = editLocation.trim();

    if (!cleanTitle) {
      setEditEventError('יש להזין כותרת למופע.');
      return;
    }

    if (!editStartsAt) {
      setEditEventError('יש להזין זמן התחלה.');
      return;
    }

    const startsAtIso = new Date(editStartsAt).toISOString();
    const endsAtIso = editEndsAt ? new Date(editEndsAt).toISOString() : null;

    if (endsAtIso && new Date(endsAtIso).getTime() <= new Date(startsAtIso).getTime()) {
      setEditEventError('זמן הסיום חייב להיות אחרי זמן ההתחלה.');
      return;
    }

    if (editNotifyAudience === 'custom' && editNotifyUserIds.length === 0) {
      setEditEventError('יש לבחור לפחות אדם אחד שיקבל התראה.');
      return;
    }
    const nextNotifyUserIds = editNotifyAudience === 'custom' ? editNotifyUserIds : [];

    const nextResponsibleUserId = editResponsibleUserId === 'none' ? null : editResponsibleUserId;
    const effectiveEndTime = endsAtIso ? new Date(endsAtIso) : new Date(startsAtIso);
    const shouldReopenCompletedEvent =
      editingEvent.status === 'completed' && effectiveEndTime.getTime() > Date.now();
    const nextStatus = shouldReopenCompletedEvent ? 'scheduled' : editingEvent.status;
    const updatePayload = {
      title: cleanTitle,
      description: cleanDescription || null,
      event_type: editEventType,
      starts_at: startsAtIso,
      ends_at: endsAtIso,
      location: cleanLocation || null,
      responsible_user_id: nextResponsibleUserId,
      notify_audience: editNotifyAudience,
      notify_user_ids: nextNotifyUserIds,
      ...(shouldReopenCompletedEvent ? { status: 'scheduled' as const } : {}),
    };

    setIsEditEventSubmitting(true);
    setEditEventError(null);

    try {
    const { data: updatedRows, error: updateError } = await supabase
      .from('events')
      .update(updatePayload)
      .eq('id', editingEvent.id)
      .select('id');

    if (updateError) {
      logSupabaseError('Event edit failed', updateError);
      setEditEventError('לא ניתן לעדכן את המופע כרגע. נסה שוב בעוד רגע.');
      return;
    }
    if (!didRowsUpdate(updatedRows)) {
      setEditEventError('לא ניתן לעדכן את המופע — אין לך הרשאה לכך, או שהמופע השתנה. רענן ונסה שוב.');
      return;
    }

    void createAuditLog(supabase, {
      userId: dbProfile.id,
      userName: dbProfile.name,
      userRole: dbProfile.role,
      actionType: 'event_updated',
      entityType: 'event',
      entityId: editingEvent.id,
      previousValue: {
        title: editingEvent.title,
        description: editingEvent.description,
        event_type: editingEvent.event_type,
        starts_at: editingEvent.starts_at,
        ends_at: editingEvent.ends_at,
        location: editingEvent.location,
        responsible_user_id: editingEvent.responsible_user_id,
        status: editingEvent.status,
      },
      newValue: {
        title: cleanTitle,
        description: cleanDescription || null,
        event_type: editEventType,
        starts_at: startsAtIso,
        ends_at: endsAtIso,
        location: cleanLocation || null,
        responsible_user_id: nextResponsibleUserId,
        ...(shouldReopenCompletedEvent ? { status: 'scheduled', reopened_from_completed: true } : {}),
      },
    });

    const selectedResponsibleUser = nextResponsibleUserId
      ? responsibleUsers.find(user => user.id === nextResponsibleUserId)
      : null;
    const nextEvent: EventView = {
      ...editingEvent,
      title: cleanTitle,
      description: cleanDescription || null,
      event_type: editEventType,
      starts_at: startsAtIso,
      ends_at: endsAtIso,
      location: cleanLocation || null,
      responsible_user_id: nextResponsibleUserId,
      notify_audience: editNotifyAudience,
      notify_user_ids: nextNotifyUserIds,
      status: nextStatus,
      responsibleName: selectedResponsibleUser ? getUserDisplayName(selectedResponsibleUser) : null,
    };

    setEvents(current => current.map(item => (item.id === editingEvent.id ? nextEvent : item)));
    setSelectedEvent(current => current && current.id === editingEvent.id ? nextEvent : current);
    setEditingEvent(null);
    setSuccess('המופע עודכן.');
    await loadEvents();
    } catch (updateError) {
      logSupabaseError('Event edit failed unexpectedly', updateError);
      setEditEventError('לא ניתן לעדכן את המופע כרגע. נסה שוב בעוד רגע.');
    } finally {
      setIsEditEventSubmitting(false);
    }
  };

  const handleStatusChange = async (event: EventView, nextStatus: EventStatus) => {
    if (!dbProfile || isEventWritePending || event.status === nextStatus || !canUpdateEventStatus(event)) return;

    const oldStatus = event.status;
    setUpdatingEventId(event.id);
    setError(null);
    setSuccess(null);

    try {
    const { data: updatedRows, error: updateError } = await supabase
      .from('events')
      .update({ status: nextStatus })
      .eq('id', event.id)
      .select('id');

    if (updateError) {
      logSupabaseError('Event status update failed', updateError);
      setError('לא ניתן לעדכן את סטטוס המופע כרגע. נסה שוב בעוד רגע.');
      return;
    }
    if (!didRowsUpdate(updatedRows)) {
      setError('לא ניתן לעדכן את סטטוס המופע — אין לך הרשאה לכך, או שהמופע השתנה. רענן ונסה שוב.');
      return;
    }

    void createAuditLog(supabase, {
      userId: dbProfile.id,
      userName: dbProfile.name,
      userRole: dbProfile.role,
      actionType: 'event_status_changed',
      entityType: 'event',
      entityId: event.id,
      previousValue: { status: oldStatus },
      newValue: { status: nextStatus },
    });

    setEvents(current => current.map(item => (item.id === event.id ? { ...item, status: nextStatus } : item)));
    setSelectedEvent(current => current && current.id === event.id ? { ...current, status: nextStatus } : current);
    setSuccess('סטטוס המופע עודכן.');
    } catch (updateError) {
      logSupabaseError('Event status update failed unexpectedly', updateError);
      setError('לא ניתן לעדכן את סטטוס המופע כרגע. נסה שוב בעוד רגע.');
    } finally {
      setUpdatingEventId(null);
    }
  };

  const handleDeleteEvent = async (event: EventView) => {
    if (!dbProfile || isEventWritePending || !canDeleteEvent(event)) return;
    setEventPendingDelete(event);
  };

  const confirmDeleteEvent = async () => {
    const event = eventPendingDelete;
    if (!event || !dbProfile) return;
    setEventPendingDelete(null);

    setIsDeletingEvent(true);
    setError(null);
    setSuccess(null);

    try {
    // A DELETE filtered out by RLS returns 204 with no error — verified
    // against the live API — so `deleteError` alone cannot tell a real
    // deletion from a denied one. Without .select('id') this reported
    // success, wrote an audit log for a deletion that never happened, and
    // dropped the row from the screen until the next refresh brought it back.
    const { data: deletedRows, error: deleteError } = await supabase
      .from('events')
      .delete()
      .eq('id', event.id)
      .select('id');

    if (deleteError || !didRowsUpdate(deletedRows)) {
      if (deleteError) logSupabaseError('Event delete failed', deleteError);
      setError('לא ניתן למחוק את המופע כרגע. בדוק שיש לך הרשאה למחוק מופע זה.');
      return;
    }

    void createAuditLog(supabase, {
      userId: dbProfile.id,
      userName: dbProfile.name,
      userRole: dbProfile.role,
      actionType: 'event_deleted',
      entityType: 'event',
      entityId: event.id,
      previousValue: {
        title: event.title,
        event_type: event.event_type,
        starts_at: event.starts_at,
        ends_at: event.ends_at,
        status: event.status,
        created_by: event.created_by,
        unit_id: event.unit_id,
      },
      newValue: null,
    });

    setSelectedEvent(null);
    setSuccess('המופע הסגור נמחק.');
    await loadEvents();
    } catch (deleteError) {
      logSupabaseError('Event delete failed unexpectedly', deleteError);
      setError('לא ניתן למחוק את המופע כרגע.');
    } finally {
      setIsDeletingEvent(false);
    }
  };

  const copyTomorrowSchedule = async () => {
    const tomorrowKey = addDaysToDateKey(getJerusalemDateKey(new Date()), 1);
    const tomorrowEvents = events
      .filter(event => event.status !== 'cancelled' && getJerusalemDateKey(event.starts_at) === tomorrowKey)
      .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());

    const tomorrowLabel = dateFromKey(tomorrowKey).toLocaleDateString('he-IL', {
      timeZone: 'Asia/Jerusalem',
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });

    const lines = [`🗓️ *לו״ז פלוגתי למחר — ${tomorrowLabel}*`, '─'.repeat(22)];

    if (tomorrowEvents.length === 0) {
      lines.push('אין מופעים מתוכננים למחר.');
    } else {
      tomorrowEvents.forEach(event => {
        const start = formatTime(event.starts_at);
        const end = formatTime(event.ends_at);
        const timeRange = end ? `${start}–${end}` : start;
        lines.push('', `🕐 ${timeRange} · *${event.title}*`);
        const details = [
          eventTypeLabels[event.event_type],
          event.location || null,
          event.responsibleName ? `אחראי: ${event.responsibleName}` : null,
        ].filter(Boolean);
        if (details.length) lines.push(details.join(' · '));
      });
    }

    lines.push('', '─'.repeat(22), '_"המשימה מעל הכול — והאנשים בראש"_');

    const result = await copyTextToClipboard(lines.join('\n'));
    if (result.ok) {
      setSuccess('לו״ז מחר הועתק — מוכן להדבקה ב-WhatsApp.');
    } else {
      setError('לא ניתן להעתיק אוטומטית. אפשר לסמן ולהעתיק ידנית.');
    }
  };

  const toCalendarEntry = (event: EventView): CalendarEntry => ({
    id: event.id,
    title: event.title,
    starts_at: event.starts_at,
    ends_at: event.ends_at,
    location: event.location,
    status: event.status,
    details: [
      eventTypeLabels[event.event_type],
      event.responsibleName ? `אחראי: ${event.responsibleName}` : null,
      event.unitName ? `מסגרת: ${event.unitName}` : null,
      event.description || null,
    ].filter(Boolean).join(' · '),
  });

  const openInGoogleCalendar = (event: EventView) => {
    window.open(buildGoogleCalendarUrl(toCalendarEntry(event)), '_blank', 'noopener,noreferrer');
  };

  const downloadScheduleAsIcs = () => {
    setError(null);
    setSuccess(null);
    const { text, count } = buildIcsCalendar(events.map(toCalendarEntry), Date.now());
    if (count === 0) {
      setError('אין מופעים קרובים לייצוא.');
      return;
    }

    const blob = new Blob([text], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'לוז-פלוגתי.ics';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
    setSuccess(`קובץ היומן ירד עם ${count} מופעים קרובים — פתיחה תוסיף אותם ליומן במכשיר.`);
  };

  const activeEventTasksCount = eventTasks.filter(task => ['open', 'in_progress', 'blocked'].includes(task.status)).length;
  const completedEventTasksCount = eventTasks.filter(task => task.status === 'completed').length;
  const activeEventRequestsCount = eventRequests.filter(request => ['open', 'in_progress', 'approved'].includes(request.status)).length;
  const completedEventRequestsCount = eventRequests.filter(request => request.status === 'completed').length;

  return (
    <div className="space-y-6">
      <SearchParamsWatcher onChange={onSearchParams} />
      <PageHeader
        title="לו״ז פלוגתי"
        subtitle="מופעים, תרגילים ותזמונים מבצעיים לפי יום ושבוע"
      />

      <div className="grid grid-cols-4 gap-3 max-sm:gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: 'היום', value: todayCount, icon: CalendarClock, hint: 'מופעים להיום' },
          { label: 'מחר', value: tomorrowCount, icon: Clock3, hint: 'תכנון מחר' },
          { label: 'השבוע', value: weekCount, icon: CalendarDays, hint: '7 ימים קדימה' },
          { label: 'הקרובים', value: allCount, icon: CheckCircle2, hint: 'כל מה שלפנינו' },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <GlassCard key={item.label} className="flex items-center justify-between py-4 max-sm:flex-col max-sm:justify-center max-sm:p-2 max-sm:text-center">
              <div>
                <p className="text-xs font-semibold text-[var(--text-muted-accessible)]">{item.label}</p>
                <p className="command-kpi mt-1 text-3xl text-[var(--text-primary)] max-sm:text-xl">{item.value}</p>
                <p className="mt-1 text-caption font-bold text-[var(--command-subtle)] max-sm:hidden">{item.hint}</p>
              </div>
              <Icon className="h-8 w-8 text-[var(--brand)] max-sm:hidden" />
            </GlassCard>
          );
        })}
      </div>

      <GlassCard className="space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-2">
            {tabs.map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setDayOffset(0);
                }}
                className={`touch-target rounded-2xl border px-3 py-2 text-xs font-bold transition ${
                  activeTab === tab.id
                    ? 'border-[var(--action)]/40 bg-[var(--action)]/12 text-[var(--color-action-on-surface)]'
                    : 'border-[var(--border-strong)] bg-[var(--tactical-glass)] text-[var(--text-muted-accessible)] hover:border-[var(--action)]/30'
                }`}
              >
                {tab.label}
                <span className="mr-2 rounded-full bg-[var(--tactical-glass)] px-2 py-0.5 text-caption text-[var(--text-primary)]">{tabCounts[tab.id] ?? 0}</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            <GlossyButton variant="slate" size="sm" onClick={() => void copyTomorrowSchedule()} disabled={isLoading}>
              <Clipboard className="h-4 w-4" />
              העתק לו״ז מחר
            </GlossyButton>
            <GlossyButton variant="slate" size="sm" onClick={downloadScheduleAsIcs} disabled={isLoading || upcomingCalendarCount === 0}>
              <Download className="h-4 w-4" />
              ייצוא ליומן (ICS)
            </GlossyButton>
            <GlossyButton variant="slate" size="sm" onClick={() => void refreshProfile()} disabled={isLoading}>
              <RefreshCw className="h-4 w-4" />
              רענן
            </GlossyButton>
            <GlossyButton variant="orange" size="sm" onClick={() => setIsFormOpen(current => !current)}>
              <Plus className="h-4 w-4" />
              מופע חדש
            </GlossyButton>
          </div>
        </div>

        {activeTab !== 'all' && (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--border-strong)] bg-[var(--tactical-glass)] p-1.5">
            <button
              type="button"
              onClick={() => setDayOffset(current => current - getTabStep(activeTab))}
              aria-label={`${stepLabel} קודם`}
              className="touch-target flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-bold text-[var(--text-muted-accessible)] transition hover:bg-[var(--surface)]"
            >
              <ChevronRight className="h-4 w-4" />
              <span className="hidden sm:inline">{stepLabel} קודם</span>
            </button>
            <div className="flex min-w-0 flex-col items-center gap-0.5 text-center">
              <span className="text-sm font-semibold text-[var(--text-primary)]">{navigationLabel}</span>
              {dayOffset !== 0 && (
                <button
                  type="button"
                  onClick={() => setDayOffset(0)}
                  className="text-caption font-bold text-[var(--color-action-on-surface)] underline-offset-2 hover:underline"
                >
                  {activeTab === 'week' ? 'חזרה לשבוע הנוכחי' : activeTab === 'tomorrow' ? 'חזרה למחר' : 'חזרה להיום'}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setDayOffset(current => current + getTabStep(activeTab))}
              aria-label={`${stepLabel} הבא`}
              className="touch-target flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-bold text-[var(--text-muted-accessible)] transition hover:bg-[var(--surface)]"
            >
              <span className="hidden sm:inline">{stepLabel} הבא</span>
              <ChevronLeft className="h-4 w-4" />
            </button>
          </div>
        )}

        {error && (
          <div className="rounded-2xl border border-[var(--color-danger)]/25 bg-[var(--color-danger)]/10 p-3 text-sm font-bold text-[var(--color-danger)]">
            {error}
          </div>
        )}
        {success && (
          <div className="rounded-2xl border border-[var(--color-success)]/25 bg-[var(--color-success)]/10 p-3 text-sm font-bold text-[var(--color-success)]">
            {success}
          </div>
        )}

        {isFormOpen && (
          <form onSubmit={handleCreateEvent} className="grid grid-cols-1 gap-4 rounded-3xl border border-[var(--brand)]/15 bg-[var(--tactical-glass)] p-4 lg:grid-cols-2">
            <label className="space-y-1 lg:col-span-2">
              <span className="text-xs font-bold text-[var(--text-muted-accessible)]">כותרת</span>
              <input
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                className="w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--tactical-glass)] px-4 py-3 text-sm font-bold text-[var(--text-primary)] outline-none focus:border-[var(--focus-ring)]"
                placeholder="לדוגמה: אימון כשירות מחלקתי"
                required
              />
            </label>

            <label className="space-y-1 lg:col-span-2">
              <span className="text-xs font-bold text-[var(--text-muted-accessible)]">תיאור</span>
              <textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                className="min-h-24 w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--tactical-glass)] px-4 py-3 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--focus-ring)]"
                placeholder="פירוט קצר, דגשים, ציוד או הכנות נדרשות"
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs font-bold text-[var(--text-muted-accessible)]">סוג מופע</span>
              <select
                value={eventType}
                onChange={(event) => setEventType(event.target.value as EventType)}
                className="w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--tactical-glass)] px-4 py-3 text-sm font-bold text-[var(--text-primary)] outline-none focus:border-[var(--focus-ring)]"
              >
                {eventTypes.map(type => <option key={type} value={type}>{eventTypeLabels[type]}</option>)}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-xs font-bold text-[var(--text-muted-accessible)]">אחראי</span>
              <select
                value={responsibleUserId}
                onChange={(event) => setResponsibleUserId(event.target.value)}
                className="w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--tactical-glass)] px-4 py-3 text-sm font-bold text-[var(--text-primary)] outline-none focus:border-[var(--focus-ring)]"
              >
                <option value="none">טרם הוקצה</option>
                {responsibleUsers.map(user => (
                  <option key={user.id} value={user.id}>{getUserDisplayName(user)} · {user.role}</option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-xs font-bold text-[var(--text-muted-accessible)]">התחלה</span>
              <input
                type="datetime-local"
                value={startsAt}
                onChange={(event) => setStartsAt(event.target.value)}
                className="w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--tactical-glass)] px-4 py-3 text-sm font-bold text-[var(--text-primary)] outline-none focus:border-[var(--focus-ring)]"
                required
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs font-bold text-[var(--text-muted-accessible)]">סיום</span>
              <input
                type="datetime-local"
                value={endsAt}
                onChange={(event) => setEndsAt(event.target.value)}
                className="w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--tactical-glass)] px-4 py-3 text-sm font-bold text-[var(--text-primary)] outline-none focus:border-[var(--focus-ring)]"
              />
            </label>

            <label className="space-y-1 lg:col-span-2">
              <span className="text-xs font-bold text-[var(--text-muted-accessible)]">מיקום</span>
              <input
                type="text"
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                className="w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--tactical-glass)] px-4 py-3 text-sm font-bold text-[var(--text-primary)] outline-none focus:border-[var(--focus-ring)]"
                placeholder="אופציונלי"
              />
            </label>

            <EventAudienceField
              audience={notifyAudience}
              onAudienceChange={setNotifyAudience}
              userIds={notifyUserIds}
              onUserIdsChange={setNotifyUserIds}
              users={responsibleUsers}
              disabled={isSubmitting}
              selectClassName="w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--tactical-glass)] px-4 py-3 text-sm font-bold text-[var(--text-primary)] outline-none focus:border-[var(--focus-ring)]"
            />

            <div className="flex flex-col gap-2 sm:flex-row lg:col-span-2">
              <GlossyButton variant="orange" type="submit" disabled={isSubmitting}>
                {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                צור מופע
              </GlossyButton>
              <GlossyButton variant="slate" onClick={() => { resetForm(); setIsFormOpen(false); }}>
                ביטול
              </GlossyButton>
            </div>
          </form>
        )}
      </GlassCard>

      {eventsTruncated && (
        <p role="status" className="rounded-[var(--radius-card)] border border-[var(--color-warning)]/25 bg-[var(--color-warning)]/10 px-4 py-3 text-meta font-bold text-[var(--color-warning)]">
          {TRUNCATION_NOTICE}
        </p>
      )}

      {isLoading ? (
        <div className="space-y-4">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : activeTab !== 'week' && visibleEvents.length === 0 ? (
        <div className="py-10">
          <EmptyState
            icon={CalendarClock}
            title={activeTab === 'all' ? 'אין מופעים קרובים' : 'אין מופעים בטווח הזמן הזה'}
            description={activeTab === 'all' && lastEventStart
              ? `המופע האחרון היה ב־${formatShortDateFromKey(getJerusalemDateKey(lastEventStart))}. מופעים שעברו נמצאים ב״השבוע״, עם החץ לשבוע קודם.`
              : 'הלו״ז נקי בטאב הנוכחי. אפשר ליצור מופע חדש או לעבור לטווח זמן אחר.'}
            actionText="צור מופע חדש"
            onAction={() => setIsFormOpen(true)}
          />
        </div>
      ) : (
        <GlassCard className="space-y-5 p-4 sm:p-5">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">ציר לו״ז</h2>
              <p className="mt-1 text-xs font-bold text-[var(--text-muted-accessible)]">מופעים מסודרים לפי יום ושעת התחלה</p>
            </div>
            <CalendarClock className="h-6 w-6 text-[var(--brand)]" />
          </div>

          {activeTab === 'week' && (
            <div className="pb-2 md:overflow-x-auto">
              {/* Phones get the days one under the other; seven columns need 980px. */}
              <div className="grid grid-cols-1 gap-3 md:min-w-[980px] md:grid-cols-7">
                {weekColumns.map(column => (
                  <section
                    key={column.dateKey}
                    className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-3 max-md:p-2 md:min-h-80"
                  >
                    <div className="sticky top-0 z-10 -mx-1 rounded-2xl border border-[var(--brand)]/14 bg-[var(--tactical-strong-glass)] px-3 py-2 shadow-[0_10px_22px_rgba(2,1,8,0.05)] max-md:mx-0 max-md:flex max-md:items-center max-md:gap-2">
                      <p className="text-sm font-semibold text-[var(--text-primary)]">{column.dayLabel}</p>
                      <p className="mt-0.5 font-mono text-xs font-semibold text-[var(--color-action-on-surface)]">{column.dateLabel}</p>
                      {column.events.length === 0 && (
                        <p className="ms-auto text-xs font-bold text-[var(--command-subtle)] md:hidden">אין מופעים</p>
                      )}
                    </div>

                    {column.events.length === 0 ? (
                      <p className="mt-4 rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--tactical-glass)] p-3 text-center text-xs font-bold text-[var(--command-subtle)] max-md:hidden">
                        אין מופעים
                      </p>
                    ) : (
                      <div className="mt-4 space-y-2 max-md:mt-2">
                        {column.events.map(event => (
                          <button
                            key={event.id}
                            type="button"
                            onClick={() => setSelectedEvent(event)}
                            className="w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--tactical-glass)] p-2.5 text-right shadow-[0_8px_18px_rgba(2,1,8,0.05)] transition hover:border-[var(--action)]/28 hover:bg-[var(--surface)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--focus-ring)]"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="shrink-0 font-mono text-caption font-semibold text-[var(--color-action-on-surface)]">
                                {formatTime(event.starts_at)}
                              </span>
                              <StatusBadge status={statusLabels[getScheduleDisplayStatus(event)]} className="min-h-5 shrink-0 px-2 text-caption" />
                            </div>
                            <h3 className="mt-1 line-clamp-2 text-xs font-semibold leading-5 text-[var(--text-primary)]">{event.title}</h3>
                            {event.location && (
                              <p className="mt-1 truncate text-caption font-bold text-[var(--text-muted-accessible)]">{event.location}</p>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </section>
                ))}
              </div>
            </div>
          )}

          <div className={activeTab === 'week' ? 'hidden' : 'space-y-7'}>
            {groupedEvents.map(dayGroup => (
              <section key={dayGroup.dayKey} className="space-y-3">
                {(activeTab === 'week' || activeTab === 'all') && (
                  <div className="sticky top-2 z-10 inline-flex rounded-full border border-[var(--brand)]/20 bg-[var(--tactical-strong-glass)] px-3 py-1 text-xs font-semibold text-[var(--color-action-on-surface)] shadow-[0_10px_22px_rgba(2,1,8,0.06)] backdrop-blur-xl">
                    {dayGroup.dayLabel}
                  </div>
                )}

                <div className="space-y-4">
                  {dayGroup.hourGroups.map(hourGroup => (
                    <div key={`${dayGroup.dayKey}-${hourGroup.hour}`} className="grid grid-cols-[4.5rem_1fr] gap-3 sm:grid-cols-[5.5rem_1fr]">
                      <div className="pt-1 text-left">
                        <div className="font-mono text-sm font-semibold text-[var(--text-primary)]">{hourGroup.hour}</div>
                        <div className="mt-1 h-full min-h-16 border-l-2 border-dashed border-[var(--brand)]/24" />
                      </div>

                      <div className="space-y-3">
                        {hourGroup.events.map(event => {
                          return (
                            <button
                              key={event.id}
                              type="button"
                              onClick={() => setSelectedEvent(event)}
                              className="w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--tactical-glass)] p-3 text-right shadow-[0_10px_26px_rgba(2,1,8,0.06)] backdrop-blur-xl transition hover:border-[var(--action)]/28 hover:bg-[var(--tactical-strong-glass)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--focus-ring)]"
                            >
                              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-xs font-semibold text-[var(--color-action-on-surface)]">
                                      {formatTime(event.starts_at)}
                                      {event.ends_at ? `-${formatTime(event.ends_at)}` : ''}
                                    </span>
                                    <h3 className="truncate text-sm font-semibold text-[var(--text-primary)] sm:text-base">{event.title}</h3>
                                  </div>
                                  <p className="mt-1 truncate text-xs font-bold text-[var(--text-muted-accessible)]">
                                    {event.location || 'לא נקבע'}
                                    {' · '}
                                    אחראי: {event.responsibleName || 'טרם הוקצה'}
                                  </p>
                                </div>
                                <div className="flex shrink-0 flex-wrap gap-1.5">
                                  <span className={`inline-flex min-h-5 items-center rounded-full border px-2 py-0.5 text-caption font-bold ${eventTypeStyles[event.event_type]}`}>
                                    {eventTypeLabels[event.event_type]}
                                  </span>
                                  <StatusBadge status={statusLabels[getScheduleDisplayStatus(event)]} className="min-h-5 px-2 text-caption" />
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </GlassCard>
      )}

      {selectedEvent && (
        <CommandOverlay
          open
          onClose={() => setSelectedEvent(null)}
          title={selectedEvent.title}
          description={formatDateTime(selectedEvent.starts_at)}
          dismissible={!isEventWritePending}
          footer={
            <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {canUpdateEventStatus(selectedEvent) ? (
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[var(--text-muted-accessible)]">סטטוס שמור</span>
              <select
                value={selectedEvent.status}
                onChange={(event) => void handleStatusChange(selectedEvent, event.target.value as EventStatus)}
                disabled={isEventWritePending}
                className="touch-target rounded-2xl border border-[var(--border-strong)] bg-[var(--tactical-glass)] px-3 py-2 text-xs font-bold text-[var(--text-primary)] outline-none focus:border-[var(--focus-ring)]"
              >
                {eventStatuses.map(status => <option key={status} value={status}>{statusLabels[status]}</option>)}
              </select>
              {updatingEventId === selectedEvent.id && <Loader2 className="h-4 w-4 animate-spin text-[var(--color-action-on-surface)]" />}
              {getScheduleDisplayStatus(selectedEvent) !== selectedEvent.status && (
                <span className="text-caption font-bold text-[var(--text-muted-accessible)]">
                  התג למעלה מחושב לפי זמן; שינוי כאן נשמר ידנית.
                </span>
              )}
            </div>
          ) : (
            <p className="text-xs font-bold text-[var(--command-subtle)]">אין הרשאת עדכון למופע זה</p>
          )}

          <div className="flex flex-wrap gap-2">
            {isUpcomingForCalendar(selectedEvent) && (
              <GlossyButton variant="slate" size="sm" onClick={() => openInGoogleCalendar(selectedEvent)}>
                <CalendarPlus className="h-4 w-4" />
                הוסף ליומן Google
              </GlossyButton>
            )}
            {canEditEvent(selectedEvent) && (
              <GlossyButton
                variant="slate"
                size="sm"
                onClick={() => openEditEvent(selectedEvent)}
                disabled={isEventWritePending}
              >
                <Pencil className="h-4 w-4" />
                ערוך מופע
              </GlossyButton>
            )}
            {canDeleteEvent(selectedEvent) && (
              <GlossyButton
                variant="slate"
                size="sm"
                onClick={() => void handleDeleteEvent(selectedEvent)}
                disabled={isEventWritePending}
                className="text-[var(--color-danger)] hover:border-[var(--color-danger)]/25 hover:bg-[var(--color-danger)]/10"
              >
                {isDeletingEvent ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                מחק מופע
              </GlossyButton>
            )}
            <GlossyButton variant="slate" size="sm" onClick={() => setSelectedEvent(null)}>
              סגור
            </GlossyButton>
          </div>
            </div>
          }
        >
            <div className="flex flex-wrap gap-2">
              <span className={`inline-flex min-h-6 items-center rounded-full border px-2.5 py-0.5 text-caption font-bold ${eventTypeStyles[selectedEvent.event_type]}`}>
                {eventTypeLabels[selectedEvent.event_type]}
              </span>
              <StatusBadge status={statusLabels[getScheduleDisplayStatus(selectedEvent)]} />
            </div>

            {selectedEvent.description && (
              <div className="mt-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-4">
                <p className="text-xs font-semibold text-[var(--command-subtle)]">תיאור</p>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-[var(--text-primary)]">{selectedEvent.description}</p>
              </div>
            )}

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-3">
                <p className="text-xs font-semibold text-[var(--command-subtle)]">התחלה</p>
                <p className="mt-1 text-sm font-bold text-[var(--text-primary)]">{formatDateTime(selectedEvent.starts_at)}</p>
              </div>
              {selectedEvent.ends_at && (
                <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-3">
                  <p className="text-xs font-semibold text-[var(--command-subtle)]">סיום</p>
                  <p className="mt-1 text-sm font-bold text-[var(--text-primary)]">{formatDateTime(selectedEvent.ends_at)}</p>
                </div>
              )}
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-3">
                <p className="text-xs font-semibold text-[var(--command-subtle)]">מיקום</p>
                <p className="mt-1 text-sm font-bold text-[var(--text-primary)]">{selectedEvent.location || 'לא נקבע'}</p>
              </div>
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-3">
                <p className="text-xs font-semibold text-[var(--command-subtle)]">יחידה</p>
                <p className="mt-1 text-sm font-bold text-[var(--text-primary)]">{selectedEvent.unitName || 'ללא יחידה'}</p>
              </div>
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-3">
                <p className="text-xs font-semibold text-[var(--command-subtle)]">אחראי</p>
                <p className="mt-1 text-sm font-bold text-[var(--text-primary)]">{selectedEvent.responsibleName || 'טרם הוקצה'}</p>
              </div>
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-3">
                <p className="text-xs font-semibold text-[var(--command-subtle)]">נוצר על ידי</p>
                <p className="mt-1 text-sm font-bold text-[var(--text-primary)]">{selectedEvent.creatorName || 'לא ידוע'}</p>
              </div>
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-3 sm:col-span-2">
                <p className="text-xs font-semibold text-[var(--command-subtle)]">נוצר בתאריך</p>
                <p className="mt-1 text-sm font-bold text-[var(--text-primary)]">{formatDateTime(selectedEvent.created_at)}</p>
              </div>
            </div>

            <div className="mt-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">משימות קשורות</h3>
                  <p className="mt-1 text-xs font-bold text-[var(--command-subtle)]">
                    {isEventTasksLoading
                      ? 'טוען משימות...'
                      : `${activeEventTasksCount} פתוחות/בתהליך/חסומות · ${completedEventTasksCount} הושלמו`}
                  </p>
                </div>
                <span className="rounded-full border border-[var(--brand)]/20 bg-[var(--brand)]/10 px-2.5 py-1 text-xs font-semibold text-[var(--color-action-on-surface)]">
                  {eventTasks.length}
                </span>
              </div>

              {!isEventTasksLoading && eventTasks.length === 0 ? (
                <p className="mt-3 rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--tactical-glass)] p-3 text-xs font-bold text-[var(--text-muted-accessible)]">
                  אין משימות קשורות למופע זה
                </p>
              ) : (
                <div className="mt-3 space-y-2">
                  {eventTasks.map(task => (
                    <div key={task.id} className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] px-3 py-2">
                      <p className="truncate text-sm font-bold text-[var(--text-primary)]">{task.title}</p>
                      <StatusBadge status={taskStatusLabels[task.status as TaskStatusCode] ?? task.status} className="min-h-5 shrink-0 px-2 text-caption" />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">דרישות קשורות</h3>
                  <p className="mt-1 text-xs font-bold text-[var(--command-subtle)]">
                    {isEventRequestsLoading
                      ? 'טוען דרישות...'
                      : `${activeEventRequestsCount} פתוחות/בטיפול · ${completedEventRequestsCount} הושלמו`}
                  </p>
                </div>
                <span className="rounded-full border border-[var(--brand)]/20 bg-[var(--brand)]/10 px-2.5 py-1 text-xs font-semibold text-[var(--color-action-on-surface)]">
                  {eventRequests.length}
                </span>
              </div>

              {!isEventRequestsLoading && eventRequests.length === 0 ? (
                <p className="mt-3 rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--tactical-glass)] p-3 text-xs font-bold text-[var(--text-muted-accessible)]">
                  אין דרישות קשורות למופע זה
                </p>
              ) : (
                <div className="mt-3 space-y-2">
                  {eventRequests.map(request => (
                    <div key={request.id} className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[var(--text-primary)]">{request.title}</p>
                        <p className="mt-0.5 text-caption font-bold text-[var(--command-subtle)]">{request.request_type || 'ללא סוג'}</p>
                      </div>
                      <StatusBadge status={requestStatusLabels[request.status as RequestStatusCode] ?? request.status} className="min-h-5 shrink-0 px-2 text-caption" />
                    </div>
                  ))}
                </div>
              )}
            </div>
        </CommandOverlay>
      )}

      {editingEvent && (
        <CommandOverlay
          open
          onClose={closeEditEvent}
          title="ערוך מופע"
          description="עדכון פרטי המופע בלי לשנות סטטוס או קשרי משימות ודרישות."
          dismissible={!isEditEventSubmitting}
          className="command-dialog-wide"
          footer={
            <div className="flex w-full flex-col gap-2 sm:flex-row">
              <GlossyButton type="submit" form={EVENT_EDIT_FORM_ID} variant="orange" size="lg" disabled={isEditEventSubmitting} className="flex-1">
                {isEditEventSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                שמור שינויים
              </GlossyButton>
              <GlossyButton type="button" variant="slate" size="lg" onClick={closeEditEvent} disabled={isEditEventSubmitting} className="flex-1">
                ביטול
              </GlossyButton>
            </div>
          }
        >
          <form id={EVENT_EDIT_FORM_ID} onSubmit={handleEditEvent} className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {editEventError && (
                <div className="rounded-2xl border border-[var(--color-danger)]/25 bg-[var(--color-danger)]/10 px-4 py-3 text-sm font-bold text-[var(--color-danger)] lg:col-span-2">
                  {editEventError}
                </div>
              )}

              <label className="space-y-1 lg:col-span-2">
                <span className="text-xs font-bold text-[var(--text-muted-accessible)]">כותרת</span>
                <input
                  type="text"
                  value={editEventTitle}
                  onChange={(event) => setEditEventTitle(event.target.value)}
                  className="command-input"
                  required
                  disabled={isEditEventSubmitting}
                />
              </label>

              <label className="space-y-1 lg:col-span-2">
                <span className="text-xs font-bold text-[var(--text-muted-accessible)]">תיאור</span>
                <textarea
                  value={editEventDescription}
                  onChange={(event) => setEditEventDescription(event.target.value)}
                  className="command-input min-h-28 resize-none"
                  disabled={isEditEventSubmitting}
                />
              </label>

              <label className="space-y-1">
                <span className="text-xs font-bold text-[var(--text-muted-accessible)]">סוג מופע</span>
                <select
                  value={editEventType}
                  onChange={(event) => setEditEventType(event.target.value as EventType)}
                  className="command-select"
                  disabled={isEditEventSubmitting}
                >
                  {eventTypes.map(type => <option key={type} value={type}>{eventTypeLabels[type]}</option>)}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-xs font-bold text-[var(--text-muted-accessible)]">אחראי</span>
                <select
                  value={editResponsibleUserId}
                  onChange={(event) => setEditResponsibleUserId(event.target.value)}
                  className="command-select"
                  disabled={isEditEventSubmitting}
                >
                  <option value="none">טרם הוקצה</option>
                  {editingEvent.responsible_user_id && !responsibleUsers.some(user => user.id === editingEvent.responsible_user_id) && (
                    <option value={editingEvent.responsible_user_id}>
                      {editingEvent.responsibleName || 'אחראי נוכחי'}
                    </option>
                  )}
                  {responsibleUsers.map(user => (
                    <option key={user.id} value={user.id}>{getUserDisplayName(user)} · {user.role}</option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-xs font-bold text-[var(--text-muted-accessible)]">התחלה</span>
                <input
                  type="datetime-local"
                  value={editStartsAt}
                  onChange={(event) => setEditStartsAt(event.target.value)}
                  className="command-input"
                  required
                  disabled={isEditEventSubmitting}
                />
              </label>

              <label className="space-y-1">
                <span className="text-xs font-bold text-[var(--text-muted-accessible)]">סיום</span>
                <input
                  type="datetime-local"
                  value={editEndsAt}
                  onChange={(event) => setEditEndsAt(event.target.value)}
                  className="command-input"
                  disabled={isEditEventSubmitting}
                />
              </label>

              <label className="space-y-1 lg:col-span-2">
                <span className="text-xs font-bold text-[var(--text-muted-accessible)]">מיקום</span>
                <input
                  type="text"
                  value={editLocation}
                  onChange={(event) => setEditLocation(event.target.value)}
                  className="command-input"
                  disabled={isEditEventSubmitting}
                />
              </label>

              <EventAudienceField
                audience={editNotifyAudience}
                onAudienceChange={setEditNotifyAudience}
                userIds={editNotifyUserIds}
                onUserIdsChange={setEditNotifyUserIds}
                users={responsibleUsers}
                disabled={isEditEventSubmitting}
                selectClassName="command-select"
              />

          </form>
        </CommandOverlay>
      )}

      <CommandConfirmDialog
        open={!!eventPendingDelete}
        onCancel={() => setEventPendingDelete(null)}
        onConfirm={() => void confirmDeleteEvent()}
        title="מחיקת מופע"
        description="האם למחוק מופע זה? משימות ודרישות הקשורות אליו יתנתקו מהמופע אך לא יימחקו."
        confirmLabel="מחק"
        destructive
        loading={isDeletingEvent}
      />
    </div>
  );
}
