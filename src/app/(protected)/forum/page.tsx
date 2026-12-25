'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  BookOpen,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  FileDown,
  FileText,
  Highlighter,
  HeartPulse,
  ListChecks,
  Lock,
  Megaphone,
  MessageSquare,
  Package,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Save,
  Scale,
  Send,
  Shield,
  Star,
  Stethoscope,
  Target,
  Trash2,
  Undo2,
  User,
  Users,
  WifiOff,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { showSquadReportsInLeadingForum } from '@/data/forum';
import { PageHeader } from '@/components/layout/PageHeader';
import { AutoGrowTextarea } from '@/components/ui/AutoGrowTextarea';
import { FieldPrivacyHint } from '@/components/ui/FieldPrivacyHint';
import { CommandConfirmDialog } from '@/components/ui/CommandDialog';
import { GlossyButton } from '@/components/ui/GlossyButton';
import { SkeletonCard } from '@/components/ui/Skeleton';
import { createAuditLog } from '@/lib/audit';
import type { AuditActionType } from '@/lib/audit';
import { ClosedForumReportError, writeWithHierarchyResolution } from '@/lib/concurrency/hierarchyWrite';
import type { HierarchyWriteResult } from '@/lib/concurrency/hierarchyWrite';
import { cacheGet, cacheSet } from '@/lib/offline/db';
import { enqueueWrite, flushWriteQueue, pendingWriteCount } from '@/lib/offline/syncEngine';
import { SAVE_TIMEOUT_MESSAGE, SaveTimeoutError, withTimeout } from '@/lib/withTimeout';
import { copyTextToClipboard } from '@/lib/clipboard';
import { aggregateCompanyStructured, assignPlatoonReports } from '@/lib/forum/companyReport';
import type { CompanyReportInput, CompanyReportPlatoon } from '@/lib/forum/companyReport';
import { advanceReportStatus } from '@/lib/forum/reportStatus';
import { currentForumDay } from '@/lib/forum/forumDay';
import { clearDraftBackup, pruneDraftBackups, readDraftBackup, shouldRestoreDraftBackup, writeDraftBackup } from '@/lib/forum/draftBackup';
import { COMPANY_GROUP, forumPdfFileName, type ForumPdfBox, type ForumPdfModel, type ForumPdfRow, type ForumPdfStatus } from '@/lib/forum/pdfExport';
import { CARRY_OVER_SOURCE_STATUSES, carryOverWindow, isCarryOverTarget, pickCarryOverSource } from '@/lib/forum/carryOver';
import type { CarryOverSourceRow } from '@/lib/forum/carryOver';
import { diffAddedWords, hasAddedText } from '@/lib/forum/textDiff';
import { decisionLines, setTaskDraft, taskDraftFromDecision } from '@/lib/taskDraft';
import {
  canMutateDailyDraft,
  canTransitionDraft,
  dailyDraftScopeKey,
  isDraftDirty,
  isLatestDailyLoad,
  nextDraftBaseline,
  shouldHydrateDraft,
  snapshotDraftFields,
} from '@/lib/forum/draftProtection';
import { useApp } from '@/lib/context/AppContext';
import { ForumDeadlineBar } from '@/components/forum/ForumDeadlineBar';
import { getPermissionLevelForRole, hasAdminAccess, hasCommanderAccess, hasCompanyWideUiAccess, normalizeRole } from '@/lib/permissions';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';
import { logSupabaseError } from '@/lib/supabase/error';
import { toDbProfile } from '@/lib/dbProfile';
import { didRowsUpdate } from '@/lib/supabase/assertUpdated';
import { sortByCompanyHierarchy } from '@/lib/roleOrder';

type ForumTab = 'posts' | 'daily';
type ReportLevel = 'squad' | 'platoon' | 'company' | 'staff';

// Never render a raw ReportLevel: it reached the user as literal 'platoon'.
const reportLevelLabels: Record<ReportLevel, string> = {
  squad: 'כיתה',
  platoon: 'מחלקה',
  company: 'פלוגה',
  staff: 'מפל״ג',
};
type ReportStatus = 'draft' | 'in_progress' | 'submitted' | 'closed';
// Why a save or submit stopped before it reached the server (audit log).
type DailySaveBlockReason = 'save_in_flight' | 'scope_mismatch' | 'node_unavailable' | 'no_owner_mapping'
  | 'identical_cancelled' | 'server_error' | 'timeout';
type StaffRole = 'medic' | 'assistant_commander' | 'logistics_nco' | 'deputy_commander';


type ForumPostRow = {
  id: string;
  title: string;
  body: string;
  author_id: string | null;
  unit_id: string | null;
  is_pinned: boolean;
  metadata: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
};

type ForumPostView = ForumPostRow & {
  authorName: string | null;
  unitName: string | null;
};

type DailyReportRow = {
  id: string;
  report_date: string;
  company_unit_id: string | null;
  platoon_unit_id: string | null;
  squad_unit_id: string | null;
  report_level: ReportLevel;
  staff_role: StaffRole | null;
  parent_report_id: string | null;
  created_by: string | null;
  owner_user_id: string | null;
  status: ReportStatus;
  content: Record<string, unknown>;
  summary_text: string | null;
  whatsapp_text: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
};

type SquadContent = {
  present_count: string;
  total_count: string;
  personnel: string;
  readiness: string;
  welfare: string;
  medical: string;
  safety: string;
  discipline: string;
  logistics: string;
  personal_requests: string;
  plan_vs_actual: string;
  network_and_knowledge: string;
  daily_lessons: string;
  next_actions: string;
  personal_note: string;
};

type StaffContent = {
  name: string;
  notes: string;
};

type CompanyContent = {
  commander_opening: string;
  tomorrow_schedule: string;
  parallel_schedule: string;
  commander_closing: string;
  company_summary: string;
  company_report_manually_edited: boolean;
};

type ReportDraft = SquadContent & StaffContent & CompanyContent;
type ReportDraftTextField = Exclude<keyof ReportDraft, 'company_report_manually_edited'>;

type DailyNode = {
  id: string;
  label: string;
  description: string;
  level: ReportLevel | 'whatsapp';
  staffRole?: StaffRole;
  group: string;
  owned: boolean;
  reportId?: string;
  ownerUserId?: string | null;
  unitId?: string | null;
  requiresOwnerMapping?: boolean;
};

// Presentation-only grouping over the existing dailyNodes — node identities, ids, and
// report lookup are untouched; this only drives the collapsed/accordion list UI.
type DailyNodeGroupView = {
  name: string;
  nodes: DailyNode[];
  total: number;
  submitted: number;
  inProgress: number;
};

type UserLookup = {
  id: string;
  name: string | null;
  email: string;
};

type UnitLookup = {
  id: string;
  name: string;
};

type ReportOwnerOption = {
  id: string;
  name: string | null;
  email: string;
  role: string;
  unit_id: string | null;
  units: { name: string } | null;
};

const squadManpowerFields: Array<{ key: keyof SquadContent; label: string }> = [
  { key: 'present_count', label: 'נוכחים' },
  { key: 'total_count', label: 'סד״כ' },
];

const squadPrimaryFields: Array<{ key: keyof SquadContent; label: string; sensitive?: boolean }> = [
  { key: 'personnel', label: 'כוח אדם' },
  { key: 'readiness', label: 'כוננות' },
  { key: 'welfare', label: 'ת״ש', sensitive: true },
  { key: 'medical', label: 'רפואה', sensitive: true },
  { key: 'safety', label: 'בטיחות' },
  { key: 'discipline', label: 'משמעת', sensitive: true },
  { key: 'logistics', label: 'לוגיסטיקה' },
  { key: 'personal_requests', label: 'בקשות אישיות', sensitive: true },
  { key: 'plan_vs_actual', label: 'תכנון מול ביצוע' },
  { key: 'next_actions', label: 'פעולות להמשך' },
];

const squadSecondaryFields: Array<{ key: keyof SquadContent; label: string; wide?: boolean }> = [
  { key: 'network_and_knowledge', label: 'רשת / ריאלי / פרגון / שימור ידע', wide: true },
  { key: 'daily_lessons', label: 'לקחים יומי' },
  { key: 'personal_note', label: 'התייחסות אישית' },
];

/** The fields that hold decisions: in the read view each can become a task. */
const decisionFields: ReadonlySet<ReportDraftTextField> = new Set(['next_actions', 'commander_closing', 'company_summary']);

const platoonNodes = [
  { id: 'platoon_1', label: 'מחלקה 1' },
  { id: 'platoon_2', label: 'מחלקה 2' },
  { id: 'platoon_3', label: 'מחלקה 3' },
  { id: 'platoon_4', label: 'מחלקה 4' },
];

const staffNodes: Array<{ id: StaffRole; label: string; roleHints: string[] }> = [
  { id: 'medic', label: 'חופ״ל', roleHints: ['חופ"ל', 'חובש', 'רפואה'] },
  { id: 'assistant_commander', label: 'מש״ד', roleHints: ['מש"ד', 'עוזר'] },
  { id: 'logistics_nco', label: 'רס״פ', roleHints: ['רס"פ', 'לוגיסט'] },
  { id: 'deputy_commander', label: 'סמ״פ', roleHints: ['סמ"פ'] },
];

const squadReadSections: Array<{ key: keyof SquadContent; label: string; icon: LucideIcon; wide?: boolean }> = [
  { key: 'personnel', label: 'כוח אדם', icon: Users },
  { key: 'readiness', label: 'כוננות', icon: Shield },
  { key: 'welfare', label: 'ת״ש', icon: HeartPulse },
  { key: 'medical', label: 'רפואה', icon: Stethoscope },
  { key: 'safety', label: 'בטיחות', icon: AlertTriangle },
  { key: 'discipline', label: 'משמעת', icon: Scale },
  { key: 'logistics', label: 'לוגיסטיקה', icon: Package },
  { key: 'personal_requests', label: 'בקשות אישיות', icon: MessageSquare },
  { key: 'plan_vs_actual', label: 'תכנון מול ביצוע', icon: BarChart3 },
  { key: 'network_and_knowledge', label: 'רשת / ניהול ריאלי / פרגון / שימור ידע', icon: BookOpen, wide: true },
  { key: 'daily_lessons', label: 'לקחים יומי', icon: Target },
  { key: 'next_actions', label: 'פעולות להמשך', icon: ListChecks },
  { key: 'personal_note', label: 'התייחסות אישית', icon: User, wide: true },
];

const companyReadSections: Array<{ key: Exclude<keyof CompanyContent, 'company_report_manually_edited'>; label: string; icon: LucideIcon }> = [
  { key: 'commander_opening', label: 'פתיחת מ״פ', icon: Megaphone },
  { key: 'company_summary', label: 'סיכום פלוגתי', icon: FileText },
  { key: 'tomorrow_schedule', label: 'לו״ז פלוגתי למחר', icon: CalendarDays },
  { key: 'parallel_schedule', label: 'לו״ז מקביל', icon: CalendarClock },
  { key: 'commander_closing', label: 'דגשי מ״פ', icon: Star },
];

function findPlatoonSummaryOwner(
  owners: ReportOwnerOption[],
  platoonLabel: string,
): ReportOwnerOption | null {
  const platoonNumber = normalizeRole(platoonLabel).match(/מחלקה\s*([1-4])/)?.[1];
  if (!platoonNumber) return null;

  const rolePattern = new RegExp(`מ"מ\\s*${platoonNumber}(?:\\D|$)`);
  const unitPattern = new RegExp(`מחלקה\\s*${platoonNumber}(?:\\D|$)`);

  return owners.find((owner) => {
    const identityLabel = normalizeRole(
      [owner.name, owner.role, owner.units?.name].filter(Boolean).join(' '),
    );
    return rolePattern.test(identityLabel) && unitPattern.test(identityLabel);
  }) ?? null;
}

// Squad slot owner: first מ״כ (any squad-commander role) whose unit is מחלקה N. Mirrors the
// platoon-summary matcher so squad slots resolve from real users like the מ״מ slots do.
function findSquadCommanderOwner(
  owners: ReportOwnerOption[],
  platoonLabel: string,
): ReportOwnerOption | null {
  const platoonNumber = normalizeRole(platoonLabel).match(/מחלקה\s*([1-4])/)?.[1];
  if (!platoonNumber) return null;

  const unitPattern = new RegExp(`מחלקה\\s*${platoonNumber}(?:\\D|$)`);

  return owners.find((owner) => {
    const role = normalizeRole(owner.role ?? '');
    const identityLabel = normalizeRole(
      [owner.name, owner.role, owner.units?.name].filter(Boolean).join(' '),
    );
    return role.includes('מ"כ') && unitPattern.test(identityLabel);
  }) ?? null;
}

const staffUnitHints: Record<StaffRole, string[]> = {
  medic: ['רפואה', 'medical'],
  assistant_commander: ['פלוגה', 'company'],
  logistics_nco: ['לוגיסטיקה', 'logistics'],
  deputy_commander: ['פלוגה', 'company'],
};

// Staff slot owner: match both the role synonym and the expected unit so staff placeholders
// resolve to the right structural owner, not just the first similarly-named role.
function findStaffOwner(
  owners: ReportOwnerOption[],
  staffId: StaffRole,
): ReportOwnerOption | null {
  return owners.find((owner) => {
    const unitName = normalizeRole(owner.units?.name ?? '').toLowerCase();
    const unitMatches = staffUnitHints[staffId].some(hint => unitName.includes(normalizeRole(hint).toLowerCase()));
    return inferStaffRole(owner.role ?? '') === staffId && unitMatches;
  }) ?? null;
}

function isPlatoonCommander(role: string) {
  const normalizedRole = normalizeRole(role);
  return normalizedRole.includes('מ"מ');
}

function isSquadCommander(role: string) {
  const normalizedRole = normalizeRole(role);
  return normalizedRole.includes('מ"כ');
}

function inferStaffRole(role: string): StaffRole | null {
  const normalizedRole = normalizeRole(role);
  // Deputies of a staff role are not that slot's owner, though their titles
  // contain its name: סרס״פ (contains רס״פ) and ע. חובש פלוגתי (contains חובש).
  if (normalizedRole.startsWith('סרס"פ') || /^ע\.\s*חובש/.test(normalizedRole)) return null;
  return staffNodes.find(staff => staff.roleHints.some(hint => normalizedRole.includes(normalizeRole(hint))))?.id ?? null;
}

function getJerusalemDateString(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find(part => part.type === 'year')?.value ?? '';
  const month = parts.find(part => part.type === 'month')?.value ?? '';
  const day = parts.find(part => part.type === 'day')?.value ?? '';
  return `${year}-${month}-${day}`;
}

function shiftDateString(value: string, days: number) {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + days);
  return getJerusalemDateString(date);
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('he-IL', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Asia/Jerusalem',
  }).format(new Date(value));
}

function formatSelectedDate(value: string) {
  return new Intl.DateTimeFormat('he-IL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jerusalem',
  }).format(new Date(`${value}T12:00:00`));
}

function emptyReportDraft(): ReportDraft {
  return {
    present_count: '',
    total_count: '',
    personnel: '',
    readiness: '',
    welfare: '',
    medical: '',
    safety: '',
    discipline: '',
    logistics: '',
    personal_requests: '',
    plan_vs_actual: '',
    network_and_knowledge: '',
    daily_lessons: '',
    next_actions: '',
    personal_note: '',
    name: '',
    notes: '',
    commander_opening: '',
    tomorrow_schedule: '',
    parallel_schedule: '',
    commander_closing: '',
    company_summary: '',
    company_report_manually_edited: false,
  };
}

const reportDraftFields = Object.keys(emptyReportDraft()) as (keyof ReportDraft)[];
// The fields whose text decides whether a report is "empty" for carry-over
// (every draft field except the company_report_manually_edited flag).
const carryOverContentKeys = reportDraftFields.filter(key => key !== 'company_report_manually_edited');

// report.content is untyped jsonb — a legacy row can hold a number where a
// string field is expected (this crashed the app once already: present_count/
// total_count stored as JSON numbers, .trim() throwing with no error
// boundary). Coerce every string-typed field on read instead of trusting the
// DB shape matches ReportDraft.
function sanitizeReportContent(base: ReportDraft, content: Record<string, unknown>): ReportDraft {
  const next = { ...base };
  for (const key of Object.keys(base) as Array<keyof ReportDraft>) {
    if (!(key in content)) continue;
    const raw = content[key];
    if (typeof base[key] === 'boolean') {
      (next as Record<string, unknown>)[key] = raw === true;
    } else if (raw !== null && raw !== undefined) {
      (next as Record<string, unknown>)[key] = String(raw);
    }
  }
  return next;
}

function draftFromReport(report: DailyReportRow | null): ReportDraft {
  if (!report) return emptyReportDraft();
  return sanitizeReportContent(emptyReportDraft(), report.content);
}

function truncateForWhatsapp(value: string) {
  const clean = value.trim();
  if (!clean) return '—';
  return clean.length > 80 ? `${clean.slice(0, 77)}…` : clean;
}

function statusLabel(status: ReportStatus | undefined) {
  if (status === 'closed') return 'נסגר';
  if (status === 'submitted') return 'הוגש / מוכן';
  if (status === 'in_progress') return 'בטיפול / נערך';
  if (status === 'draft') return 'לא התחיל / טיוטה';
  return 'לא התחיל / טיוטה';
}

function statusTone(status: ReportStatus | undefined) {
  if (status === 'closed') return 'border-[var(--text-primary)]/15 bg-[var(--surface)] text-[var(--text-primary)]';
  if (status === 'submitted') return 'border-[var(--color-success)]/25 bg-[var(--color-success)]/10 text-[var(--color-success)]';
  if (status === 'in_progress') return 'border-[var(--brand)]/25 bg-[var(--brand)]/10 text-[var(--color-action-on-surface)]';
  return 'border-[var(--border-subtle)] bg-[var(--tactical-glass)] text-[var(--text-muted-accessible)]';
}

function statusDotTone(status: ReportStatus | undefined) {
  if (status === 'closed') return 'bg-[var(--text-primary)]';
  if (status === 'submitted') return 'bg-[var(--color-success)]';
  if (status === 'in_progress') return 'bg-[var(--color-warning)]';
  return 'bg-[var(--command-subtle)]';
}

function isDateInputValue(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return !Number.isNaN(new Date(`${value}T00:00:00`).getTime());
}

export default function ForumPage() {
  const { currentUser, isLoading: isContextLoading, refreshProfile } = useApp();
  const [posts, setPosts] = useState<ForumPostView[]>([]);
  // ponytail: 'posts' is unreachable now (the tab switcher was removed per the
  // commander's request — the free-form board is replaced by the דגשי מ״פ
  // strip above the daily forum). renderPostsTab()/handleForumTabChange and
  // their dedicated state are left in place, unused, rather than ripped out
  // in the same pass as this file's own invariants (see
  // docs/checkpoints/FORUM_DAILY_STRUCTURED_FLOW_CHECKPOINT.md §5) make it the highest-risk
  // file in the app to bulk-edit blind.
  const [activeTab, setActiveTab] = useState<ForumTab>('daily');
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [isPinned, setIsPinned] = useState(false);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editPostTitle, setEditPostTitle] = useState('');
  const [editPostBody, setEditPostBody] = useState('');
  const [editPostPinned, setEditPostPinned] = useState(false);
  const [editPostError, setEditPostError] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState(() => currentForumDay());
  const [dailyDateInputValue, setDailyDateInputValue] = useState(selectedDate);
  const [dailyReports, setDailyReports] = useState<DailyReportRow[]>([]);
  const [isOfflineDaily, setIsOfflineDaily] = useState(false);
  const [dailyCachedAt, setDailyCachedAt] = useState<number | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [selectedNodeId, setSelectedNodeId] = useState('own-report');
  // Explicit user expand/collapse overrides per group name; anything not here follows the
  // role default (commanders start collapsed, everyone else starts expanded).
  const [groupToggles, setGroupToggles] = useState<Record<string, boolean>>({});
  const [isTreeCollapsed, setIsTreeCollapsed] = useState(false);
  const [isToggleOverList, setIsToggleOverList] = useState(false);
  // Watches the bottom-left corner, where the floating toggle sits: while the
  // role list is there, the toggle would cover a platoon's status.
  const watchRoleList = useCallback((list: HTMLElement | null) => {
    if (!list) return;
    const observer = new IntersectionObserver(
      entries => setIsToggleOverList(entries[entries.length - 1].isIntersecting),
      { rootMargin: '-75% -70% 0px 0px' },
    );
    observer.observe(list);
    return () => {
      observer.disconnect();
      setIsToggleOverList(false);
    };
  }, []);

  useEffect(() => {
    try {
      setIsTreeCollapsed(window.localStorage.getItem('command_forum_tree_collapsed') === '1');
    } catch {
      /* storage unavailable */
    }
  }, []);

  const toggleTreeCollapsed = () => {
    setIsTreeCollapsed(current => {
      const next = !current;
      try {
        window.localStorage.setItem('command_forum_tree_collapsed', next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  };
  const reportPanelRef = useRef<HTMLElement>(null);
  const dailyLoadVersion = useRef(0);
  const loadedDailyScope = useRef<string | null>(null);
  const [reportDraft, setReportDraft] = useState<ReportDraft>(() => emptyReportDraft());
  const reportDraftRef = useRef(reportDraft);
  const reportDraftBaseline = useRef(reportDraft);
  const hydratedDailyDraftScope = useRef<string | null>(null);
  const dailySaveInFlight = useRef(false);
  // When the user last pressed שמור / הגש: the next message scrolls into view
  // next to the buttons (not on page load, e.g. the restored-text notice).
  const dailyFeedbackRequested = useRef(false);
  const reportActionFeedbackRef = useRef<HTMLDivElement>(null);
  const [isDailyLoading, setIsDailyLoading] = useState(false);
  const [isDailySaving, setIsDailySaving] = useState(false);
  const [reportPendingDelete, setReportPendingDelete] = useState<DailyReportRow | null>(null);
  const [dailyError, setDailyError] = useState<string | null>(null);
  const [dailySuccess, setDailySuccess] = useState<string | null>(null);
  // PDF for Notability (13.11.2026): building, or a ready file waiting for a second tap.
  const [isPdfBuilding, setIsPdfBuilding] = useState(false);
  const [pendingPdf, setPendingPdf] = useState<{ blob: Blob; fileName: string } | null>(null);
  const [ownerOptions, setOwnerOptions] = useState<ReportOwnerOption[]>([]);
  const [selectedOwnerId, setSelectedOwnerId] = useState('');
  const [commanderReportLevel, setCommanderReportLevel] = useState<ReportLevel>(showSquadReportsInLeadingForum ? 'squad' : 'platoon');
  const [commanderStaffRole, setCommanderStaffRole] = useState<StaffRole>('medic');
  const [whatsappMode, setWhatsappMode] = useState<'short' | 'detailed'>('short');
  const [isEditingReport, setIsEditingReport] = useState(false);
  const [companyGeneratedAt, setCompanyGeneratedAt] = useState<string | null>(null);
  const [companyReportWarnings, setCompanyReportWarnings] = useState<string[]>([]);
  const [isCompanyReportBusy, setIsCompanyReportBusy] = useState(false);
  const [showCompanyRefreshConfirm, setShowCompanyRefreshConfirm] = useState(false);
  const [showCompanyPublishConfirm, setShowCompanyPublishConfirm] = useState(false);
  const lastHydratedCompanyReportId = useRef<string | null | undefined>(undefined);
  // Carry-over ("העתק מאתמול"): the previous submitted/closed report of the
  // selected slot, keyed by the draft scope it was loaded for, plus the scopes
  // where the user dismissed it ("התחל דוח ריק") or asked for it on a slot
  // that is not their own (no auto-fill there).
  const [carryOverSource, setCarryOverSource] = useState<{ scope: string; report: CarryOverSourceRow } | null>(null);
  const [dismissedCarryOverScopes, setDismissedCarryOverScopes] = useState<ReadonlySet<string>>(() => new Set());
  const [acceptedCarryOverScopes, setAcceptedCarryOverScopes] = useState<ReadonlySet<string>>(() => new Set());
  // "What's new since the previous report" (מ״פ, 06.12.2026): the same slot's
  // previous submitted/closed report, read for any report shown read-only —
  // the commander reading a platoon's report included — so the words added
  // or changed since can be marked. Separate from carryOverSource, which
  // only loads where the reader may copy into the slot.
  const [changesBase, setChangesBase] = useState<{ scope: string; report: CarryOverSourceRow } | null>(null);
  const [showChanges, setShowChanges] = useState(true);
  // The section whose decisions are listed for picking one: "<report>:<field>".
  const [openDecisions, setOpenDecisions] = useState<string | null>(null);
  const router = useRouter();

  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const dbProfile = useMemo(() => toDbProfile(currentUser), [currentUser]);
  const profilePermissionLevel = dbProfile?.permission_level ?? getPermissionLevelForRole(currentUser?.role ?? '');
  const canSeeAll = Boolean(currentUser && hasCompanyWideUiAccess(dbProfile?.role ?? currentUser.role, profilePermissionLevel));
  // Bulk-closing the whole forum needs the DB's "commander update all" RLS
  // policy on forum_daily_reports, gated by is_commander (מ"פ, סמ"פ, מש"ד
  // since migration 051, or permission_level >= 90). Without it the write
  // silently narrows to "owner update own" and closes only the caller's own
  // report, so this mirrors is_commander exactly rather than reusing canSeeAll.
  const canPublishForum = Boolean(currentUser) && hasCommanderAccess(dbProfile?.role ?? currentUser?.role, profilePermissionLevel);
  const staffRole = useMemo(() => inferStaffRole(dbProfile?.role ?? currentUser?.role ?? ''), [currentUser?.role, dbProfile?.role]);
  const ownerLabels = useMemo(() => new Map(ownerOptions.map(owner => [
    owner.id,
    `${owner.name || owner.email} · ${owner.role}${owner.units?.name ? ` · ${owner.units.name}` : ''}`,
  ])), [ownerOptions]);

  useEffect(() => {
    setDailyDateInputValue(selectedDate);
  }, [selectedDate]);

  const allDailyNodes = useMemo<DailyNode[]>(() => {
    if (canSeeAll) {
      const platoonSummaryOwners = new Map(
        platoonNodes.map((platoon) => [
          platoon.id,
          findPlatoonSummaryOwner(ownerOptions, platoon.label),
        ]),
      );
      const squadSlotOwners = new Map(
        platoonNodes.map((platoon) => [
          platoon.id,
          findSquadCommanderOwner(ownerOptions, platoon.label),
        ]),
      );
      const staffSlotOwners = new Map(
        staffNodes.map((staff) => [staff.id, findStaffOwner(ownerOptions, staff.id)]),
      );
      const matchedPlatoonSummaryOwnerIds = new Set(
        [...platoonSummaryOwners.values()]
          .filter((owner): owner is ReportOwnerOption => owner !== null)
          .map((owner) => owner.id),
      );
      const matchedSquadOwnerIds = new Set(
        [...squadSlotOwners.values()]
          .filter((owner): owner is ReportOwnerOption => owner !== null)
          .map((owner) => owner.id),
      );
      const matchedStaffOwnerIds = new Set(
        [...staffSlotOwners.values()]
          .filter((owner): owner is ReportOwnerOption => owner !== null)
          .map((owner) => owner.id),
      );
      // Hide a report from "דוחות קיימים" when a structural slot already represents that
      // owner+level (so it shows once, in its slot, not duplicated in the dynamic list).
      const dynamicReportNodes: DailyNode[] = dailyReports
        .filter((report) => {
          if (!report.owner_user_id) return true;
          if (report.report_level === 'platoon') return !matchedPlatoonSummaryOwnerIds.has(report.owner_user_id);
          if (report.report_level === 'squad') return !matchedSquadOwnerIds.has(report.owner_user_id);
          if (report.report_level === 'staff') return !matchedStaffOwnerIds.has(report.owner_user_id);
          // The "סיכום פלוגתי" slot resolves to the viewer's own company report.
          if (report.report_level === 'company') return report.owner_user_id !== dbProfile?.id;
          return true;
        })
        .map(report => ({
        id: `report-${report.id}`,
        label: ownerLabels.get(report.owner_user_id ?? '') ?? 'דוח קיים',
        description: `${report.report_level === 'staff' ? staffNodes.find(staff => staff.id === report.staff_role)?.label ?? 'מפל״ג' : reportLevelLabels[report.report_level] ?? report.report_level} · ${report.metadata?.created_for_by_commander ? 'נוצר ע״י מפקד' : 'דוח קיים'}`,
        level: report.report_level,
        staffRole: report.staff_role ?? undefined,
        group: report.report_level === 'staff' ? 'מפל״ג · דוחות קיימים' : 'דוחות קיימים',
        owned: report.owner_user_id === dbProfile?.id,
        reportId: report.id,
        ownerUserId: report.owner_user_id,
        unitId: report.platoon_unit_id ?? report.squad_unit_id ?? report.company_unit_id,
        }));

      return [
        ...platoonNodes.flatMap(platoon => {
          const summaryOwner = platoonSummaryOwners.get(platoon.id) ?? null;
          return [
          {
            id: `${platoon.id}-summary`,
            label: `${platoon.label} · סיכום מ״מ`,
            description: 'סיכום מחלקתי',
            level: 'platoon' as const,
            group: platoon.label,
            owned: false,
            ownerUserId: summaryOwner?.id,
            unitId: summaryOwner?.unit_id,
            requiresOwnerMapping: !summaryOwner,
          },
          {
            id: `${platoon.id}-squads`,
            label: `${platoon.label} · דיווחי מ״כים`,
            description: 'דיווחי כיתות קיימים',
            level: 'squad' as const,
            group: platoon.label,
            owned: false,
            ownerUserId: squadSlotOwners.get(platoon.id)?.id,
            unitId: squadSlotOwners.get(platoon.id)?.unit_id,
            requiresOwnerMapping: !squadSlotOwners.get(platoon.id),
          },
          ];
        }),
        ...staffNodes.map(staff => {
          const staffOwner = staffSlotOwners.get(staff.id) ?? null;
          const isOwn = staffRole === staff.id;
          return {
            id: `staff-${staff.id}`,
            label: staff.label,
            description: 'דיווח מפל״ג מקצועי',
            level: 'staff' as const,
            staffRole: staff.id,
            group: 'מפל״ג',
            owned: isOwn,
            ownerUserId: isOwn ? undefined : staffOwner?.id,
            unitId: isOwn ? undefined : staffOwner?.unit_id,
            requiresOwnerMapping: !isOwn && !staffOwner,
          };
        }),
        {
          id: 'company-summary',
          label: 'סיכום פלוגתי',
          description: 'פתיחת מ״פ, לו״ז ודגשים',
          level: 'company',
          group: 'פלוגה',
          owned: true,
        },
        ...dynamicReportNodes,
        {
          id: 'whatsapp',
          label: 'תוצר WhatsApp',
          description: 'תצוגת סיכום יומי מרוכזת',
          level: 'whatsapp',
          group: 'פלוגה',
          owned: false,
        },
      ];
    }

    if (isPlatoonCommander(dbProfile?.role ?? currentUser?.role ?? '')) {
      return [
        {
          id: 'platoon-squads',
          label: 'דיווחי מ״כים במחלקה שלי',
          description: 'מוצג לפי שיוך יחידה זמין',
          level: 'squad',
          group: 'המחלקה שלי',
          owned: false,
        },
        {
          id: 'own-report',
          label: 'סיכום מחלקתי שלי',
          description: 'ריכוז יומי של המחלקה',
          level: 'platoon',
          group: 'המחלקה שלי',
          owned: true,
        },
      ];
    }

    if (isSquadCommander(dbProfile?.role ?? currentUser?.role ?? '')) {
      return [{
        id: 'own-report',
        label: 'הדיווח היומי שלי',
        description: 'דיווח אישי/כיתתי',
        level: 'squad',
        group: 'הכיתה שלי',
        owned: true,
      }];
    }

    if (staffRole) {
      const staff = staffNodes.find(item => item.id === staffRole);
      return [{
        id: 'own-report',
        label: staff?.label ?? 'דיווח מקצועי',
        description: 'החלק המקצועי שלי',
        level: 'staff',
        staffRole,
        group: 'מפל״ג',
        owned: true,
      }];
    }

    return [{
      id: 'own-report',
      label: 'הדיווח היומי שלי',
      description: 'דיווח אישי',
      level: 'squad',
      group: 'אישי',
      owned: true,
    }];
  }, [canSeeAll, currentUser?.role, dailyReports, dbProfile?.id, dbProfile?.role, ownerLabels, ownerOptions, staffRole]);

  // Keep legacy squad reports and their owner mapping intact, while excluding both
  // structural slots and dynamic reports from the leading forum and its counters.
  // A squad user's own form stays available; this is presentation, not an access rule.
  const dailyNodes = useMemo(() => {
    const isLeadingForumView = canSeeAll || isPlatoonCommander(dbProfile?.role ?? currentUser?.role ?? '');
    return isLeadingForumView && !showSquadReportsInLeadingForum
      ? allDailyNodes.filter(node => node.level !== 'squad')
      : allDailyNodes;
  }, [allDailyNodes, canSeeAll, currentUser?.role, dbProfile?.role]);

  const selectedNode = dailyNodes.find(node => node.id === selectedNodeId);

  const getDailyDraftScope = (date: string, nodeId: string, ownerSelection = selectedOwnerId) => {
    const node = dailyNodes.find(item => item.id === nodeId);
    return dailyDraftScopeKey({
      date,
      profileId: dbProfile?.id ?? '',
      nodeId,
      ownerId: node?.ownerUserId ?? (node?.owned ? dbProfile?.id ?? '' : ownerSelection),
      reportLevel: node?.level ?? 'unknown',
      staffRole: node?.staffRole,
    });
  };

  const selectedDailyDraftScope = getDailyDraftScope(selectedDate, selectedNodeId);
  const unavailableDailyDraftMessage = 'הדוח שאליו שייכת הטיוטה אינו זמין עוד. הטיוטה נשמרה מקומית ולא תישמר עד שתבחר כיצד להמשיך.';
  const mismatchedDailyDraftMessage = 'טיוטת הדוח אינה תואמת לדוח הנבחר. השמירה נחסמה כדי למנוע שמירה בדוח אחר.';

  // מחלקה 2, 16.12.2026: the report was saved but never submitted — "שמור" was
  // the prominent button, and its message did not say a step was missing.
  // The company summary goes out with "הפץ וסגור", so it needs no such reminder.
  const awaitsSubmit = selectedNode?.level !== 'company';
  const savedNotSubmittedMessage = awaitsSubmit
    ? 'הטיוטה נשמרה, אבל הדוח עוד לא הוגש. כשסיימת, לחץ "הגש לדרג הבא".'
    : 'הדיווח נשמר';

  // A save that fails because the login expired used to say "בדוק הרשאות",
  // and pressing again failed the same way. Tell the user what to do; the
  // text itself is kept on the device (draftBackup.ts) and comes back after
  // signing in again.
  // Every failure is also recorded (recordSaveBlocked), and the message shows
  // the server's own code: מחלקה 2, 25.12.2026 — a commander reported failed
  // saves for days, and nothing on screen or in the log said what came back.
  const saveFailureMessage = async (failure: unknown, fallback: string) => {
    if (failure instanceof ClosedForumReportError) return failure.message;
    if (failure instanceof SaveTimeoutError) {
      recordSaveBlocked('timeout');
      return SAVE_TIMEOUT_MESSAGE;
    }
    try {
      const { data } = await withTimeout(supabase.auth.getSession(), 5_000);
      if (!data.session) return 'החיבור שלך לאתר פג. הטקסט שכתבת שמור במכשיר הזה — התחבר מחדש, פתח את הדוח, והוא יחזור לטופס.';
    } catch {
      /* unknown: keep the general message */
    }
    const { code, message } = (failure ?? {}) as { code?: unknown; message?: unknown };
    const serverCode = typeof code === 'string' && code ? code : null;
    recordSaveBlocked('server_error', serverCode, typeof message === 'string' ? message.slice(0, 300) : null);
    return serverCode ? `${fallback} (קוד ${serverCode})` : fallback;
  };

  // Close, reopen, return, delete and publish had no time limit: one request
  // that never answered left every button on the page disabled until a
  // reload. Same 20-second limit as save; the page is released either way.
  const actionFailureMessage = (failure: unknown, fallback: string) => (
    failure instanceof SaveTimeoutError ? 'הפעולה לא הגיעה לשרת תוך 20 שניות. בדוק את החיבור ונסה שוב.' : fallback
  );

  const requestDailyScopeTransition = (nextScope: string) => {
    if (dailySaveInFlight.current) return false;
    const draftIsDirty = isDraftDirty(reportDraftRef.current, reportDraftBaseline.current, reportDraftFields);
    const currentDraftScope = hydratedDailyDraftScope.current ?? selectedDailyDraftScope;
    if (!canTransitionDraft(
      currentDraftScope,
      nextScope,
      draftIsDirty,
      () => window.confirm('יש שינויים שלא נשמרו. מעבר לתאריך או לדוח אחר ימחק אותם. להמשיך?'),
    )) return false;

    if (nextScope !== currentDraftScope) {
      // Unsaved text the user just agreed to drop must not come back later.
      if (draftIsDirty) {
        try { clearDraftBackup(window.localStorage, currentDraftScope); } catch { /* storage unavailable */ }
      }
      const emptyDraft = emptyReportDraft();
      reportDraftRef.current = emptyDraft;
      reportDraftBaseline.current = emptyDraft;
      hydratedDailyDraftScope.current = null;
      setReportDraft(emptyDraft);
      setIsEditingReport(false);
      setCompanyGeneratedAt(null);
      setCompanyReportWarnings([]);
    }
    return true;
  };

  const transitionDailyDate = (nextDate: string) => {
    if (nextDate === selectedDate) return true;
    const nextScope = getDailyDraftScope(nextDate, selectedNodeId);
    if (!requestDailyScopeTransition(nextScope)) return false;

    dailyLoadVersion.current += 1;
    loadedDailyScope.current = null;
    setDailyReports([]);
    setSelectedDate(nextDate);
    setDailyDateInputValue(nextDate);
    return true;
  };

  const commitDailyDateInput = (value = dailyDateInputValue) => {
    const nextDate = value.trim();
    if (isDateInputValue(nextDate) && transitionDailyDate(nextDate)) return;
    setDailyDateInputValue(selectedDate);
  };

  const handleSelectDailyNode = (event: React.MouseEvent<HTMLButtonElement>) => {
    const { nodeId, fromReportEnd } = event.currentTarget.dataset;
    if (!nodeId) return;

    const nextScope = getDailyDraftScope(selectedDate, nodeId);
    if (!requestDailyScopeTransition(nextScope)) return;

    setSelectedNodeId(nodeId);
    requestAnimationFrame(() => {
      // From the buttons under a report: open the next one at its top, at once.
      // "nearest" would keep the reader at the bottom of the new report.
      if (fromReportEnd) {
        reportPanelRef.current?.scrollIntoView({ block: 'start', behavior: 'auto' });
        return;
      }
      const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      reportPanelRef.current?.scrollIntoView({
        block: 'nearest',
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
      });
    });
  };

  const handleForumTabChange = (nextTab: ForumTab) => {
    if (nextTab === activeTab) return;
    if (activeTab === 'daily' && !requestDailyScopeTransition(`tab:${nextTab}`)) return;
    setActiveTab(nextTab);
  };

  const handleDailyOwnerChange = (nextOwnerId: string) => {
    const nextScope = getDailyDraftScope(selectedDate, selectedNodeId, nextOwnerId);
    if (!requestDailyScopeTransition(nextScope)) return;
    setSelectedOwnerId(nextOwnerId);
  };

  const replaceWithCleanDailyDraft = (draft: ReportDraft, scope = selectedDailyDraftScope) => {
    const snapshot = snapshotDraftFields(draft, reportDraftFields);
    reportDraftRef.current = snapshot;
    reportDraftBaseline.current = snapshot;
    hydratedDailyDraftScope.current = scope;
    setReportDraft(snapshot);
  };

  const recordDailyDraftSave = (draft: ReportDraft, succeeded: boolean) => {
    reportDraftBaseline.current = nextDraftBaseline(
      reportDraftBaseline.current,
      draft,
      succeeded,
      reportDraftFields,
    );
    if (succeeded) hydratedDailyDraftScope.current = selectedDailyDraftScope;
  };

  const discardUnavailableDailyDraft = () => {
    const nextNode = dailyNodes[0];
    if (!nextNode || !window.confirm('יש שינויים שלא נשמרו. מחיקת הטיוטה ובחירת דוח אחר אינן ניתנות לביטול. להמשיך?')) return;
    const droppedScope = hydratedDailyDraftScope.current;
    if (droppedScope) {
      try { clearDraftBackup(window.localStorage, droppedScope); } catch { /* storage unavailable */ }
    }

    const emptyDraft = emptyReportDraft();
    reportDraftRef.current = emptyDraft;
    reportDraftBaseline.current = emptyDraft;
    hydratedDailyDraftScope.current = null;
    setReportDraft(emptyDraft);
    setIsEditingReport(false);
    setCompanyGeneratedAt(null);
    setCompanyReportWarnings([]);
    setDailyError(null);
    setSelectedNodeId(nextNode.id);
  };

  const toggleDailyGroup = (groupName: string, currentlyExpanded: boolean) => {
    setGroupToggles(previous => ({ ...previous, [groupName]: !currentlyExpanded }));
  };

  const findReportForNode = useCallback((node: DailyNode | undefined) => {
    if (!node || node.level === 'whatsapp') return null;
    if (node.reportId) return dailyReports.find(report => report.id === node.reportId) ?? null;
    if (node.ownerUserId) {
      return dailyReports.find(report => (
        report.report_level === node.level
        && report.owner_user_id === node.ownerUserId
        && (node.staffRole ? report.staff_role === node.staffRole : true)
      )) ?? null;
    }
    if (node.owned) {
      return dailyReports.find(report => report.report_level === node.level && report.owner_user_id === dbProfile?.id && (node.staffRole ? report.staff_role === node.staffRole : true)) ?? null;
    }
    if (node.staffRole && !node.requiresOwnerMapping) {
      return dailyReports.find(report => report.report_level === 'staff' && report.staff_role === node.staffRole) ?? null;
    }
    if (node.level === 'company') {
      return dailyReports.find(report => report.report_level === 'company' && report.owner_user_id === dbProfile?.id) ?? null;
    }
    return null;
  }, [dailyReports, dbProfile?.id]);

  // Group the existing nodes by their group label (first-appearance order) and derive per-group
  // submission counters for the accordion headers. The WhatsApp output node is a view, not a
  // report slot, so it never counts toward the group totals.
  const dailyNodeGroups = useMemo<DailyNodeGroupView[]>(() => {
    const groups: DailyNodeGroupView[] = [];
    const byName = new Map<string, DailyNodeGroupView>();
    dailyNodes.forEach(node => {
      let group = byName.get(node.group);
      if (!group) {
        group = { name: node.group, nodes: [], total: 0, submitted: 0, inProgress: 0 };
        byName.set(node.group, group);
        groups.push(group);
      }
      group.nodes.push(node);
      if (node.level === 'whatsapp') return;
      group.total += 1;
      const status = findReportForNode(node)?.status;
      if (status === 'submitted' || status === 'closed') group.submitted += 1;
      else if (status === 'in_progress') group.inProgress += 1;
    });
    return groups;
  }, [dailyNodes, findReportForNode]);

  // The reports before and after the open one, in the order of the list on
  // screen. Slots with nobody assigned and no report have nothing to read.
  const reportsInOrder = dailyNodeGroups
    .flatMap(group => group.nodes)
    .filter(node => node.level !== 'whatsapp' && (!node.requiresOwnerMapping || findReportForNode(node)));
  const selectedReportIndex = reportsInOrder.findIndex(node => node.id === selectedNodeId);
  const previousReportNode = selectedReportIndex > 0 ? reportsInOrder[selectedReportIndex - 1] : undefined;
  const nextReportNode = selectedReportIndex >= 0 ? reportsInOrder[selectedReportIndex + 1] : undefined;

  const selectedReport = findReportForNode(selectedNode);
  const canReopenSelectedReport = Boolean(
    selectedReport?.status === 'closed'
      && dbProfile
      && (selectedReport.created_by === dbProfile.id || selectedReport.owner_user_id === dbProfile.id || canSeeAll),
  );
  // Derived per-report rather than only for the current selection, so the
  // confirm handlers can re-check the snapshot they captured instead of
  // trusting `selectedReport`, which a background loadDailyReports can change
  // while the dialog is open.
  const canMutateReport = (report: DailyReportRow | null | undefined) => Boolean(
    report
      && dbProfile
      && (canSeeAll || report.created_by === dbProfile.id || report.owner_user_id === dbProfile.id),
  );
  const canDeleteSelectedReport = canMutateReport(selectedReport);
  const canUseDraftFormForSelectedNode = Boolean(
    !selectedReport
      && selectedNode
      && selectedNode.level !== 'whatsapp'
      && !selectedNode.requiresOwnerMapping
      && (selectedNode.owned || selectedNode.ownerUserId || (canSeeAll && selectedNode.level === 'company')),
  );
  const isSelectedReportReadOnly = selectedReport?.status === 'closed' && !canReopenSelectedReport;

  // Carry-over target: the slot this form writes to (same owner + level +
  // staff role the save would use), when its report for the day is still
  // empty. Auto-fill happens only on the viewer's own slot; on someone else's
  // slot (a commander looking at a מ״מ) it is offered as a button.
  const carryOverLevel: ReportLevel | null = selectedNode && selectedNode.level !== 'whatsapp' ? selectedNode.level : null;
  const carryOverOwnerId = selectedReport
    ? selectedReport.owner_user_id
    : canUseDraftFormForSelectedNode ? selectedNode?.ownerUserId ?? dbProfile?.id ?? null : null;
  const carryOverStaffRole = carryOverLevel === 'staff' ? selectedReport?.staff_role ?? selectedNode?.staffRole ?? null : null;
  // The previous report can be copied in again at any time while the form is
  // editable — into an empty form, after "התחל דוח ריק", or over what is
  // already written — because mistakes happen (מ״פ, 20.11.2026). It fills on
  // its own only while the day's report is still empty; "התחל דוח ריק" stops
  // that, but never hides the button.
  const canCopyCarryOver = Boolean(carryOverLevel && carryOverOwnerId && !isSelectedReportReadOnly);
  const isSelectedSlotCarryOverTarget = canCopyCarryOver && isCarryOverTarget(selectedReport, carryOverContentKeys);
  const pendingCarryOver = canCopyCarryOver && carryOverSource?.scope === selectedDailyDraftScope
    ? carryOverSource.report
    : null;
  const isOwnCarryOverSlot = Boolean(dbProfile) && carryOverOwnerId === dbProfile?.id;
  const appliedCarryOver = pendingCarryOver
    && isSelectedSlotCarryOverTarget
    && !dismissedCarryOverScopes.has(selectedDailyDraftScope)
    && (isOwnCarryOverSlot || acceptedCarryOverScopes.has(selectedDailyDraftScope))
    ? pendingCarryOver
    : null;

  // The commander's own company-level report holds the distributable company summary
  // (the new company_report_* keys live inside its content JSONB).
  const companyReport = useMemo(
    () => dailyReports.find(report => report.report_level === 'company' && report.owner_user_id === dbProfile?.id) ?? null,
    [dailyReports, dbProfile?.id],
  );
  const isCompanyReportLocked = companyReport?.status === 'closed';

  // The מ״פ's own written note for the day — always shown at the top of the
  // daily forum (not conditionally hidden), so the strip is a stable part of
  // the page you can always come back to for a given date, per-date like the
  // report itself, not tied to whether it happens to be filled in yet.
  const commanderHighlight = String(
    companyReport?.content.commander_closing ?? companyReport?.content.company_summary ?? '',
  ).trim();

  const generateWhatsappText = useCallback((mode: 'short' | 'detailed' = whatsappMode) => {
    const divider = '─'.repeat(22);
    const lines = [`📋 *פורום מוביל פלוגתי — ${formatSelectedDate(selectedDate)}*`];
    if (dbProfile) lines.push(`👤 ${dbProfile.name} · ${dbProfile.role}`);
    const visibleReportCount = dailyReports.filter(report => showSquadReportsInLeadingForum || report.report_level !== 'squad').length;
    lines.push(divider, `סטטוס כללי: ${visibleReportCount} דיווחים נטענו`);

    // Resolve platoon reports the same way the (QA-passed) structured company aggregation
    // does: owner_user_id (מ״מ N role + מחלקה N unit) first, metadata.node_label only as a
    // last-resort fallback. Never by array index/order — that swapped מחלקה 1/2 content.
    const platoons: CompanyReportPlatoon[] = platoonNodes.map((platoon, index) => ({
      number: index + 1,
      label: platoon.label,
      ownerUserId: findPlatoonSummaryOwner(ownerOptions, platoon.label)?.id ?? null,
    }));
    const { byNumber: platoonByNumber, unidentified: unidentifiedPlatoonReports } =
      assignPlatoonReports(dailyReports, platoons);
    const squadReports = showSquadReportsInLeadingForum
      ? dailyReports.filter(report => report.report_level === 'squad')
      : [];

    // Company manpower overview — sum present/total across the mapped platoons using the same
    // assignPlatoonReports source of truth as the structured aggregation, so the WhatsApp summary
    // leads with the platoon picture (e.g. 124/138) and can never diverge from the aggregated total.
    const sumPlatoonCount = (raw: unknown): number | null => {
      const text = typeof raw === 'string' ? raw.trim() : typeof raw === 'number' ? String(raw) : '';
      if (!text) return null;
      const parsed = Number(text.replace(/[^\d.-]/g, ''));
      return Number.isFinite(parsed) ? parsed : null;
    };
    let companyPresentTotal: number | null = null;
    let companySdkTotal: number | null = null;
    let submittedPlatoonCount = 0;
    platoons.forEach(platoon => {
      const report = platoonByNumber.get(platoon.number);
      if (!report) return;
      if (report.status === 'submitted' || report.status === 'closed') submittedPlatoonCount += 1;
      const present = sumPlatoonCount(report.content.present_count);
      const total = sumPlatoonCount(report.content.total_count);
      if (present !== null) companyPresentTotal = (companyPresentTotal ?? 0) + present;
      if (total !== null) companySdkTotal = (companySdkTotal ?? 0) + total;
    });
    lines.push(
      `מצבה פלוגתית: ${companyPresentTotal ?? '—'}/${companySdkTotal ?? '—'}`,
      `דוחות מחלקה שהוגשו: ${submittedPlatoonCount}/${platoons.length}`,
    );

    if (
      platoonByNumber.size === 0
      && unidentifiedPlatoonReports.length === 0
      && squadReports.length === 0
    ) {
      lines.push('', 'מחלקות: טרם הוגשו דיווחים.');
    }

    const renderPlatoonReport = (label: string, report: { content: Record<string, unknown>; status: ReportStatus }) => {
      const content = { ...emptyReportDraft(), ...report.content };
      const manpower = content.present_count || content.total_count
        ? `${content.present_count || '—'}/${content.total_count || '—'}`
        : '—';

      if (mode === 'short') {
        lines.push(
          '',
          `*${label}* · ${statusLabel(report.status)}`,
          `👥 מצבה: ${manpower}`,
          `🛡️ כוננות: ${truncateForWhatsapp(content.readiness)}`,
          `📦 לוגיסטיקה: ${truncateForWhatsapp(content.logistics)}`,
          `🎯 דגש: ${truncateForWhatsapp(content.next_actions || content.daily_lessons)}`,
        );
      } else {
        lines.push(
          '',
          `*${label}* · ${statusLabel(report.status)}`,
          `👥 מצבה: ${manpower}`,
          `🧍 כוח אדם: ${content.personnel || '—'}`,
          `🩹 ת״ש: ${content.welfare || '—'}`,
          `🏥 רפואה: ${content.medical || '—'}`,
          `📦 לוגיסטיקה: ${content.logistics || '—'}`,
          `🛡️ כוננות: ${content.readiness || '—'}`,
          `📊 תכנון מול ביצוע: ${content.plan_vs_actual || '—'}`,
          `🎯 לקח יומי: ${content.daily_lessons || '—'}`,
          `▶️ פעולות להמשך: ${content.next_actions || '—'}`,
        );
      }
    };

    platoons.forEach(platoon => {
      const report = platoonByNumber.get(platoon.number);
      if (!report) {
        lines.push('', `*${platoon.label}* · טרם הוגש`);
        return;
      }
      renderPlatoonReport(platoon.label, report);
    });
    unidentifiedPlatoonReports.forEach(report => {
      renderPlatoonReport('מחלקה לא מזוהה', report);
    });

    lines.push('', '🧰 *מפל״ג*');
    staffNodes.forEach(staffNode => {
      const report = dailyReports.find(item => item.report_level === 'staff' && item.staff_role === staffNode.id);
      if (!report) {
        lines.push(`${staffNode.label}: טרם הוגש`);
        return;
      }
      const content = { ...emptyReportDraft(), ...report.content };
      const notes = content.notes || 'הוגש';
      lines.push(`${staffNode.label}: ${mode === 'short' ? truncateForWhatsapp(notes) : notes}`);
    });

    const company = dailyReports.find(report => report.report_level === 'company');
    if (company) {
      const content = { ...emptyReportDraft(), ...company.content };
      lines.push(
        '',
        '⭐ *דגשי מ״פ / סיכום פלוגתי*',
        content.company_summary || content.commander_closing || 'טרם מולא',
        '',
        '🗓️ *לו״ז פלוגתי למחר*',
        content.tomorrow_schedule || 'טרם מולא',
      );
      if (mode === 'detailed') {
        lines.push('', '🔁 *לו״ז מקביל*', content.parallel_schedule || 'טרם מולא');
      }
    } else {
      lines.push('', '⭐ *דגשי מ״פ / סיכום פלוגתי*', 'טרם מולא');
    }

    lines.push('', divider, '_"המשימה מעל הכול — והאנשים בראש"_');

    return lines.join('\n');
  }, [dailyReports, dbProfile, ownerOptions, selectedDate, whatsappMode]);

  // The whole company forum as a PDF to write on in Notability, in the
  // company's own landscape template (מ״פ, 28.11.2026; layout in
  // lib/forum/pdfExport.ts): a cell gets the report's text only when there
  // is text, otherwise it stays empty for the pen. Same report sources as
  // generateWhatsappText.
  const buildForumPdfModel = useCallback((): ForumPdfModel => {
    const platoons: CompanyReportPlatoon[] = platoonNodes.map((platoon, index) => ({
      number: index + 1,
      label: platoon.label,
      ownerUserId: findPlatoonSummaryOwner(ownerOptions, platoon.label)?.id ?? null,
    }));
    const { byNumber: platoonByNumber, unidentified } = assignPlatoonReports(dailyReports, platoons);

    // The template's columns (מ״פ, 28.11.2026), in its order.
    const columnFields: Array<[keyof SquadContent, string]> = [
      ['personnel', 'כוח אדם'],
      ['readiness', 'כוננות'],
      ['welfare', 'ת״ש'],
      ['medical', 'רפואה'],
      ['safety', 'בטיחות'],
      ['discipline', 'משמעת'],
      ['personal_requests', 'בקשות אישיות'],
      ['plan_vs_actual', 'תכנון מול ביצוע'],
      ['daily_lessons', 'לקח יומי'],
    ];
    // Forum fields the template has no column for: a last page, only if written.
    const extraFields: Array<[keyof SquadContent, string]> = [
      ['logistics', 'לוגיסטיקה'],
      ['next_actions', 'פעולות להמשך'],
      ['network_and_knowledge', 'רשת / ריאלי / פרגון / שימור ידע'],
      ['personal_note', 'התייחסות אישית'],
    ];
    const textOf = (raw: unknown) => (typeof raw === 'string' ? raw.trim() : '');
    const extras: ForumPdfBox[] = [];

    // Who handed in, only when the day's reports are really here: not after a
    // failed load, and not from an old copy on the device. Otherwise a report
    // that was handed in would be printed as missing.
    const knowsSubmissions = canSeeAll && !isOfflineDaily && loadedDailyScope.current !== null;
    const statusOf = (report: { status?: string } | null | undefined): ForumPdfStatus | undefined => {
      if (!knowsSubmissions) return undefined;
      if (!report) return 'missing';
      return report.status === 'submitted' || report.status === 'closed' ? 'submitted' : 'draft';
    };

    const platoonRow = (label: string, raw: Record<string, unknown> | null): ForumPdfRow => {
      const content = { ...emptyReportDraft(), ...(raw ?? {}) };
      const manpower = textOf(content.present_count) || textOf(content.total_count)
        ? `${textOf(content.present_count) || '—'}/${textOf(content.total_count) || '—'}`
        : undefined;
      extraFields.forEach(([key, title]) => {
        const body = textOf(content[key]);
        if (body) extras.push({ group: label, title, body });
      });
      return { label, sublabel: manpower, cells: columnFields.map(([key]) => textOf(content[key])) };
    };

    const platoonRows = platoons.map((platoon): ForumPdfRow => {
      const report = platoonByNumber.get(platoon.number);
      return { ...platoonRow(platoon.label, report?.content ?? null), status: statusOf(report) };
    });
    unidentified.forEach(report => platoonRows.push(platoonRow('לא מזוהה', report.content)));

    // מפל״ג: each staff officer's notes in their box; the table row takes a
    // column's text from whichever staff report wrote in it.
    const staffReports = staffNodes.map(staffNode => ({
      staffNode,
      content: (() => {
        const report = dailyReports.find(item => item.report_level === 'staff' && item.staff_role === staffNode.id);
        return report ? { ...emptyReportDraft(), ...report.content } : null;
      })(),
    }));
    const staffCell = (key: keyof SquadContent) => {
      const written = staffReports.filter(({ content }) => content && textOf(content[key]));
      if (written.length === 1) return textOf(written[0].content![key]);
      return written.map(({ staffNode, content }) => `${staffNode.label}: ${textOf(content![key])}`).join('\n');
    };
    const staffBoxTitles: Array<[StaffRole, string]> = [
      ['medic', 'חופ״ל'],
      ['logistics_nco', 'רס״פ'],
      ['assistant_commander', 'משה״ד'],
      ['deputy_commander', 'סמ״פ'],
    ];

    const company = dailyReports.find(report => report.report_level === 'company');
    const companyContent = company ? { ...emptyReportDraft(), ...company.content } : null;
    ([
      ['commander_opening', 'פתיחת מ״פ'],
      ['tomorrow_schedule', 'לו״ז פלוגתי למחר'],
      ['parallel_schedule', 'לו״ז מקביל'],
    ] as const).forEach(([key, title]) => {
      const body = textOf(companyContent?.[key]);
      if (body) extras.push({ group: COMPANY_GROUP, title, body });
    });

    const [year, month, day] = selectedDate.split('-');
    return {
      title: `פורום מוביל — ${formatSelectedDate(selectedDate)}`,
      date: day && month && year ? `${day}.${month}.${year}` : selectedDate,
      columns: columnFields.map(([, title]) => title),
      staffRow: { label: 'מפל״ג', cells: columnFields.map(([key]) => staffCell(key)) },
      staffBoxes: staffBoxTitles.map(([role, title]) => ({
        title,
        body: textOf(staffReports.find(({ staffNode }) => staffNode.id === role)?.content?.notes),
        status: statusOf(dailyReports.find(report => report.report_level === 'staff' && report.staff_role === role)),
      })),
      commanderBoxes: [
        { title: 'משמעויות עולות', body: textOf(companyContent?.company_summary) },
        { title: 'דגשים שלי', body: textOf(companyContent?.commander_closing) },
      ],
      platoonRows,
      extras,
      emblem: true,
    };
  }, [canSeeAll, dailyReports, isOfflineDaily, ownerOptions, selectedDate]);

  const finishPdfHandoff = (result: 'shared' | 'downloaded' | 'cancelled' | 'needs_tap', blob: Blob, fileName: string) => {
    if (result === 'needs_tap') {
      setPendingPdf({ blob, fileName });
      setDailySuccess('ה־PDF מוכן. לחץ "פתח לשיתוף" ובחר Notability.');
      return;
    }
    setPendingPdf(null);
    if (result === 'downloaded') setDailySuccess('ה־PDF ירד למכשיר.');
    if (result === 'shared') setDailySuccess('ה־PDF נשלח.');
  };

  const exportForumPdf = async () => {
    if (isPdfBuilding) return;
    setIsPdfBuilding(true);
    setDailyError(null);
    setDailySuccess(null);
    try {
      // Loaded on demand: most visits never export.
      const { renderForumPdf, handOffPdf } = await import('@/lib/forum/pdfRender');
      const model = buildForumPdfModel();
      const blob = await renderForumPdf(model);
      const fileName = forumPdfFileName(selectedDate);
      finishPdfHandoff(await handOffPdf(blob, fileName, model.title), blob, fileName);
    } catch {
      setDailyError('לא ניתן ליצור PDF כרגע. נסה שוב.');
    } finally {
      setIsPdfBuilding(false);
    }
  };

  const sharePendingPdf = async () => {
    if (!pendingPdf) return;
    const { handOffPdf } = await import('@/lib/forum/pdfRender');
    finishPdfHandoff(await handOffPdf(pendingPdf.blob, pendingPdf.fileName, 'פורום מוביל'), pendingPdf.blob, pendingPdf.fileName);
  };

  const pdfButtons = (variant: 'orange' | 'slate') => (
    <>
      <GlossyButton variant={variant} size="sm" onClick={() => void exportForumPdf()} disabled={isPdfBuilding}>
        <FileDown className="h-4 w-4" />
        {isPdfBuilding ? 'מכין PDF…' : 'ייצוא PDF'}
      </GlossyButton>
      {pendingPdf && (
        <GlossyButton variant="orange" size="sm" onClick={() => void sharePendingPdf()}>
          פתח לשיתוף
        </GlossyButton>
      )}
    </>
  );

  const copyWhatsappText = async () => {
    const result = await copyTextToClipboard(generateWhatsappText());
    if (result.ok) {
      setDailySuccess('פלט WhatsApp הועתק');
    } else {
      setDailyError('לא ניתן להעתיק אוטומטית. אפשר לסמן ולהעתיק ידנית.');
    }
  };

  const loadPosts = useCallback(async () => {
    if (isContextLoading) return;

    if (!currentUser) {
      setIsLoading(false);
      setError('לא נמצא משתמש מחובר. יש להתחבר מחדש.');
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const { data: rawPosts, error: postsError } = await supabase
        .from('forum_posts')
        .select('id,title,body,author_id,unit_id,is_pinned,metadata,created_at,updated_at')
        .order('is_pinned', { ascending: false })
        .order('created_at', { ascending: false })
        .returns<ForumPostRow[]>();

      if (postsError) throw postsError;

      const authorIds = [...new Set((rawPosts ?? []).map(post => post.author_id).filter((id): id is string => Boolean(id)))];
      const unitIds = [...new Set((rawPosts ?? []).map(post => post.unit_id).filter((id): id is string => Boolean(id)))];
      const [authorsResult, unitsResult] = await Promise.all([
        authorIds.length
          ? supabase.from('users').select('id,name,email').in('id', authorIds).returns<UserLookup[]>()
          : Promise.resolve({ data: [] as UserLookup[], error: null }),
        unitIds.length
          ? supabase.from('units').select('id,name').in('id', unitIds).returns<UnitLookup[]>()
          : Promise.resolve({ data: [] as UnitLookup[], error: null }),
      ]);

      if (authorsResult.error) logSupabaseError('Forum author lookup failed', authorsResult.error);
      if (unitsResult.error) logSupabaseError('Forum unit lookup failed', unitsResult.error);

      const authorNames = new Map((authorsResult.data ?? []).map(user => [user.id, user.name || user.email]));
      const unitNames = new Map((unitsResult.data ?? []).map(unit => [unit.id, unit.name]));
      setPosts((rawPosts ?? []).map(post => ({
        ...post,
        authorName: post.author_id ? authorNames.get(post.author_id) ?? null : null,
        unitName: post.unit_id ? unitNames.get(post.unit_id) ?? null : null,
      })));
    } catch (loadError) {
      logSupabaseError('Forum posts load failed', loadError);
      setError('לא ניתן לטעון את הפורום כרגע. נסה לרענן את הדף בעוד רגע.');
    } finally {
      setIsLoading(false);
    }
  }, [currentUser, isContextLoading, supabase]);

  const loadDailyReports = useCallback(async (date: string) => {
    if (!dbProfile) return;

    const loadVersion = ++dailyLoadVersion.current;
    const loadScope = [
      dbProfile.id,
      dbProfile.unit_id ?? '',
      dbProfile.role,
      dbProfile.permission_level,
      date,
    ].join(':');
    setIsDailyLoading(true);
    setDailyError(null);

    // Scoped per user — a shared device must not surface one commander's
    // cached reports to the next person who signs in.
    const cacheKey = `forum:reports:${dbProfile.id}:${date}`;

    if (!navigator.onLine) {
      const cached = await cacheGet<DailyReportRow[]>(cacheKey);
      if (isLatestDailyLoad(loadVersion, dailyLoadVersion.current)) {
        setIsOfflineDaily(true);
        setDailyCachedAt(cached?.cachedAt ?? null);
        loadedDailyScope.current = loadScope;
        setDailyReports(cached?.data ?? []);
        setIsDailyLoading(false);
      }
      return;
    }
    setIsOfflineDaily(false);

    try {
      const { data, error: loadError } = await withTimeout(supabase
        .from('forum_daily_reports')
        .select('id,report_date,company_unit_id,platoon_unit_id,squad_unit_id,report_level,staff_role,parent_report_id,created_by,owner_user_id,status,content,summary_text,whatsapp_text,metadata,created_at,updated_at')
        .eq('report_date', date)
        .order('report_level', { ascending: true })
        .order('created_at', { ascending: true })
        .returns<DailyReportRow[]>());

      if (loadError) throw loadError;
      if (isLatestDailyLoad(loadVersion, dailyLoadVersion.current)) {
        loadedDailyScope.current = loadScope;
        setDailyReports(data ?? []);
        void cacheSet(cacheKey, data ?? []);
      }
    } catch (loadError) {
      logSupabaseError('Forum daily reports load failed', loadError);
      const cached = await cacheGet<DailyReportRow[]>(cacheKey);
      if (isLatestDailyLoad(loadVersion, dailyLoadVersion.current)) {
        if (cached) {
          setIsOfflineDaily(true);
          setDailyCachedAt(cached.cachedAt);
          loadedDailyScope.current = loadScope;
          setDailyReports(cached.data);
        } else {
          setDailyError('לא ניתן לטעון את הדיווחים היומיים כרגע. נסה שוב בעוד רגע.');
        }
      }
    } finally {
      if (isLatestDailyLoad(loadVersion, dailyLoadVersion.current)) setIsDailyLoading(false);
    }
  }, [dbProfile, supabase]);

  const loadOwnerOptions = useCallback(async () => {
    if (!canSeeAll) {
      setOwnerOptions([]);
      return;
    }

    // The unit name is embedded (one round trip to the database, not two).
    // users has two FKs to units, so the embed names the column.
    const { data, error: usersError } = await supabase
      .from('users')
      .select('id,name,email,role,unit_id,units!unit_id(name)')
      .eq('status', 'active')
      .eq('role_approval_status', 'approved')
      .order('name', { ascending: true })
      .returns<ReportOwnerOption[]>();

    if (usersError) {
      logSupabaseError('Forum daily report owner options load failed', usersError);
      setOwnerOptions([]);
      return;
    }

    // In company-hierarchy order, so "first match" for a platoon's owner is always the
    // same person (two profiles can share a role, e.g. a test profile).
    setOwnerOptions(sortByCompanyHierarchy((data ?? []).map(owner => ({
      ...owner,
      units: owner.units?.name ? { name: owner.units.name } : null,
    }))));
  }, [canSeeAll, supabase]);

  // loadPosts() used to run here on every mount, firing 1-3 queries whose
  // results only ever feed renderPostsTab() — and 'posts' is unreachable
  // (activeTab is initialised to 'daily' and handleForumTabChange has no
  // caller since the tab switcher was removed).
  //
  // Simply gating the call was wrong and briefly broke this page: loadPosts'
  // `finally` block owned the page-wide setIsLoading(false), so the dead
  // subsystem's loader was load-bearing for the live daily forum. With no
  // call, isLoading never cleared and the page sat on skeletons forever.
  // This effect takes over that ownership and nothing else — same guards,
  // same not-signed-in message, no queries. loadPosts stays defined for the
  // unreachable tab's own create/delete flows.
  useEffect(() => {
    if (isContextLoading) return;
    if (!currentUser) {
      setIsLoading(false);
      setError('לא נמצא משתמש מחובר. יש להתחבר מחדש.');
      return;
    }
    setIsLoading(false);
  }, [currentUser, isContextLoading]);

  useEffect(() => {
    if (activeTab !== 'daily' || !dbProfile) return;
    void loadDailyReports(selectedDate);
  }, [activeTab, dbProfile, loadDailyReports, selectedDate]);

  useEffect(() => {
    if (!dbProfile) return;
    void pendingWriteCount(dbProfile.id).then(setPendingSyncCount);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dailyReports, dbProfile?.id]);

  useEffect(() => {
    if (!dbProfile) return;

    const trySync = async () => {
      const result = await flushWriteQueue(supabase, dbProfile.id);
      setPendingSyncCount(await pendingWriteCount(dbProfile.id));
      if (result.abandoned > 0) {
        setDailyError(`${result.abandoned} שינויים שנשמרו במכשיר לא הצליחו להישמר בשרת ובוטלו. ייתכן שהדוח נמחק או שאין לך הרשאה לערוך אותו.`);
      }
      if (result.applied > 0) await loadDailyReports(selectedDate);
    };

    void trySync();
    const onOnline = () => void trySync();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
    // selectedDate is a real dependency: without it a reconnect reloads
    // whichever date was selected when this effect last ran, not the one
    // on screen now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dbProfile?.id, selectedDate]);

  useEffect(() => {
    if (activeTab !== 'daily' || !canSeeAll) return;
    void loadOwnerOptions();
  }, [activeTab, canSeeAll, loadOwnerOptions]);

  useEffect(() => {
    if (activeTab !== 'daily' || !selectedNode || selectedNode.level === 'whatsapp') return;
    const draftIsDirty = isDraftDirty(reportDraftRef.current, reportDraftBaseline.current, reportDraftFields);
    if (!shouldHydrateDraft(draftIsDirty)) return;

    // An empty report with a carry-over source opens filled from it. The fill
    // is the clean baseline (not a dirty edit): leaving without saving loses
    // nothing — it is rebuilt from the source on return — and only what the
    // user types afterwards counts as unsaved. An existing empty report opens
    // straight in the editor, so the read view never shows copied text as if
    // it were already saved.
    const nextDraft = appliedCarryOver
      ? sanitizeReportContent(emptyReportDraft(), appliedCarryOver.content ?? {})
      : draftFromReport(selectedReport);
    const snapshot = snapshotDraftFields(nextDraft, reportDraftFields);
    reportDraftRef.current = snapshot;
    reportDraftBaseline.current = snapshot;
    hydratedDailyDraftScope.current = selectedDailyDraftScope;
    setReportDraft(snapshot);
    setIsEditingReport(Boolean(appliedCarryOver && selectedReport));
    if (selectedNode.level === 'company') {
      setCompanyGeneratedAt(null);
      setCompanyReportWarnings([]);
    }
  }, [activeTab, appliedCarryOver, selectedDailyDraftScope, selectedNode, selectedReport]);

  // Unsaved text kept on this device (draftBackup.ts). Both effects wait
  // until the day's reports have loaded: before that an existing report looks
  // missing, and the copy would be judged against the wrong version.

  useEffect(() => {
    try {
      pruneDraftBackups(window.localStorage);
    } catch {
      /* storage unavailable */
    }
  }, []);

  // Put typed-but-unsaved text back after the tab was reloaded or the login
  // expired. Runs after the hydrate effect above (declaration order), so it
  // compares against the form the report would otherwise open with.
  useEffect(() => {
    if (activeTab !== 'daily' || isDailyLoading || loadedDailyScope.current === null) return;
    if (!selectedNode || selectedNode.level === 'whatsapp') return;
    const scope = hydratedDailyDraftScope.current;
    if (!scope || scope !== selectedDailyDraftScope) return;
    if (isDraftDirty(reportDraftRef.current, reportDraftBaseline.current, reportDraftFields)) return;
    if (isSelectedReportReadOnly || selectedReport?.status === 'closed') return;
    let storage: Storage;
    try {
      storage = window.localStorage;
    } catch {
      return;
    }
    const backup = readDraftBackup<ReportDraft>(storage, scope);
    if (!shouldRestoreDraftBackup(backup, selectedReport?.updated_at ?? null, reportDraftRef.current, reportDraftFields) || !backup) return;
    const restored = snapshotDraftFields({ ...reportDraftRef.current, ...backup.draft }, reportDraftFields);
    reportDraftRef.current = restored;
    setReportDraft(restored);
    setIsEditingReport(true);
    setDailySuccess('החזרנו טקסט שכתבת במכשיר הזה ולא נשמר. בדוק אותו ולחץ שמור.');
  }, [activeTab, isDailyLoading, isSelectedReportReadOnly, selectedDailyDraftScope, selectedNode, selectedReport]);

  // Keep the copy in step with the form: written while there is unsaved
  // text, removed once the form matches what is saved.
  useEffect(() => {
    if (activeTab !== 'daily' || isDailyLoading || loadedDailyScope.current === null) return;
    const scope = hydratedDailyDraftScope.current;
    if (!scope || scope !== selectedDailyDraftScope) return;
    try {
      if (isDraftDirty(reportDraftRef.current, reportDraftBaseline.current, reportDraftFields)) {
        writeDraftBackup(window.localStorage, scope, snapshotDraftFields(reportDraftRef.current, reportDraftFields), selectedReport?.updated_at ?? null);
      } else {
        clearDraftBackup(window.localStorage, scope);
      }
    } catch {
      /* storage unavailable */
    }
  }, [activeTab, isDailyLoading, reportDraft, selectedDailyDraftScope, selectedReport]);

  // Carry-over source read: the latest submitted/closed report of the same
  // slot (owner + level + staff role) in the 7 days before the selected date.
  // A plain SELECT under the user's own RLS — an owner sees their own rows, a
  // commander sees all — so no schema or policy change. Read-only: nothing is
  // written until the user saves the form. Skipped offline and while the
  // day's reports are still loading (the slot may turn out not to be empty).
  useEffect(() => {
    if (activeTab !== 'daily' || isDailyLoading || isOfflineDaily) return;
    if (!canCopyCarryOver || !carryOverOwnerId || !carryOverLevel) return;
    const scope = selectedDailyDraftScope;
    let cancelled = false;

    void (async () => {
      const { from } = carryOverWindow(selectedDate);
      let query = supabase
        .from('forum_daily_reports')
        .select('id,report_date,status,content')
        .eq('owner_user_id', carryOverOwnerId)
        .eq('report_level', carryOverLevel)
        .in('status', [...CARRY_OVER_SOURCE_STATUSES])
        .lt('report_date', selectedDate)
        .gte('report_date', from);
      if (carryOverStaffRole) query = query.eq('staff_role', carryOverStaffRole);
      const { data, error: sourceError } = await query
        .order('report_date', { ascending: false })
        .returns<CarryOverSourceRow[]>();

      if (cancelled) return;
      if (sourceError) {
        // Best-effort: without a source the form simply opens empty, as before.
        logSupabaseError('Forum carry-over source load failed', sourceError);
        return;
      }
      const source = pickCarryOverSource(data ?? [], selectedDate, carryOverContentKeys);
      setCarryOverSource(source ? { scope, report: source } : null);
    })();

    return () => {
      cancelled = true;
    };
  }, [
    activeTab,
    canCopyCarryOver,
    carryOverLevel,
    carryOverOwnerId,
    carryOverStaffRole,
    isDailyLoading,
    isOfflineDaily,
    selectedDailyDraftScope,
    selectedDate,
    supabase,
  ]);
  // End carry-over source read

  // Previous report to mark today's changes against. Same query and window as
  // carry-over, under the reader's own RLS, but for every reader of the slot.
  useEffect(() => {
    if (activeTab !== 'daily' || isDailyLoading || isOfflineDaily) return;
    if (!carryOverOwnerId || !carryOverLevel || !selectedReport) return;
    const scope = selectedDailyDraftScope;
    let cancelled = false;

    void (async () => {
      const { from } = carryOverWindow(selectedDate);
      let query = supabase
        .from('forum_daily_reports')
        .select('id,report_date,status,content')
        .eq('owner_user_id', carryOverOwnerId)
        .eq('report_level', carryOverLevel)
        .in('status', [...CARRY_OVER_SOURCE_STATUSES])
        .lt('report_date', selectedDate)
        .gte('report_date', from);
      if (carryOverStaffRole) query = query.eq('staff_role', carryOverStaffRole);
      const { data, error: baseError } = await query
        .order('report_date', { ascending: false })
        .returns<CarryOverSourceRow[]>();

      if (cancelled) return;
      if (baseError) {
        // Best-effort: without a base the report simply shows unmarked.
        logSupabaseError('Forum changes base load failed', baseError);
        return;
      }
      const base = pickCarryOverSource(data ?? [], selectedDate, carryOverContentKeys);
      setChangesBase(base ? { scope, report: base } : null);
    })();

    return () => {
      cancelled = true;
    };
  }, [
    activeTab,
    carryOverLevel,
    carryOverOwnerId,
    carryOverStaffRole,
    isDailyLoading,
    isOfflineDaily,
    selectedDailyDraftScope,
    selectedDate,
    selectedReport,
    supabase,
  ]);

  const applyCarryOverNow = () => {
    if (!pendingCarryOver) return;
    const copied = sanitizeReportContent(emptyReportDraft(), pendingCarryOver.content ?? {});
    const scope = selectedDailyDraftScope;
    if (isSelectedSlotCarryOverTarget) {
      // The day's report is still empty: the copy is the clean starting point.
      if (
        isDraftDirty(reportDraftRef.current, reportDraftBaseline.current, reportDraftFields)
        && !window.confirm('יש שינויים שלא נשמרו. ההעתקה תחליף אותם בתוכן הדוח הקודם. להמשיך?')
      ) return;
      replaceWithCleanDailyDraft(copied);
      setAcceptedCarryOverScopes(current => new Set(current).add(scope));
      setDismissedCarryOverScopes(current => {
        const next = new Set(current);
        next.delete(scope);
        return next;
      });
    } else {
      // The day's report already holds text: the copy replaces it in the form
      // only, as an unsaved edit, until the user presses שמור.
      if (!window.confirm('מה שכתוב בדוח של היום יוחלף בתוכן הדוח הקודם. שום דבר לא נשמר עד שתלחץ שמור. להמשיך?')) return;
      const snapshot = snapshotDraftFields(copied, reportDraftFields);
      reportDraftRef.current = snapshot;
      hydratedDailyDraftScope.current = scope;
      setReportDraft(snapshot);
    }
    setIsEditingReport(true);
  };

  const dismissCarryOver = () => {
    if (
      isDraftDirty(reportDraftRef.current, reportDraftBaseline.current, reportDraftFields)
      && !window.confirm('יש שינויים שלא נשמרו. התחלת דוח ריק תמחק אותם. להמשיך?')
    ) return;
    const scope = selectedDailyDraftScope;
    replaceWithCleanDailyDraft(draftFromReport(selectedReport));
    // Stops the automatic fill; the "copy" button stays, so this can be undone.
    setDismissedCarryOverScopes(current => new Set(current).add(scope));
    setAcceptedCarryOverScopes(current => {
      const next = new Set(current);
      next.delete(scope);
      return next;
    });
  };

  // Hydrate the company-report editor meta from its row, but only when the underlying report
  // identity changes — so a content reload (e.g. our own save) never re-flags manual edits or
  // clobbers the commander's in-progress structured edits. The field values themselves live in
  // reportDraft (synced by the effect above, same as a מ״מ report). The "rolled up at" stamp is
  // an in-session indicator only (build fills the form without persisting), so it resets here.
  useEffect(() => {
    const reportId = companyReport?.id ?? null;
    if (lastHydratedCompanyReportId.current === reportId) return;
    lastHydratedCompanyReportId.current = reportId;
    setCompanyGeneratedAt(null);
    setCompanyReportWarnings([]);
  }, [companyReport]);

  // Close the company report confirm dialogs on Escape (unless an action is in flight).
  useEffect(() => {
    if (!showCompanyRefreshConfirm && !showCompanyPublishConfirm) return;
    const handleDialogKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isCompanyReportBusy) {
        setShowCompanyRefreshConfirm(false);
        setShowCompanyPublishConfirm(false);
      }
    };
    window.addEventListener('keydown', handleDialogKeyDown);
    return () => window.removeEventListener('keydown', handleDialogKeyDown);
  }, [showCompanyRefreshConfirm, showCompanyPublishConfirm, isCompanyReportBusy]);

  useEffect(() => {
    if (dailyNodes.some(node => node.id === selectedNodeId)) return;
    if (isDraftDirty(reportDraftRef.current, reportDraftBaseline.current, reportDraftFields)) return;
    setSelectedNodeId(dailyNodes[0]?.id ?? 'own-report');
  }, [dailyNodes, selectedNodeId]);

  // A tab left open on the phone overnight stayed on yesterday's date, so the
  // next report was written into yesterday's. Coming back to the page moves it
  // to the new forum day — unless there is unsaved text, or another date was
  // chosen on purpose.
  const lastForumDay = useRef(selectedDate);
  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState !== 'visible') return;
      const today = currentForumDay();
      if (today === lastForumDay.current) return;
      if (selectedDate !== lastForumDay.current) {
        lastForumDay.current = today;
        return;
      }
      if (dailySaveInFlight.current) return;
      lastForumDay.current = today;
      if (isDraftDirty(reportDraftRef.current, reportDraftBaseline.current, reportDraftFields)) {
        setDailyError(`שים לב: הדוח הפתוח הוא של ${formatSelectedDate(selectedDate)}, ויש בו טקסט שלא נשמר. לדוח של היום לחץ "היום" למעלה.`);
        return;
      }
      transitionDailyDate(today);
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('pageshow', onReturn);
    return () => {
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('pageshow', onReturn);
    };
  });

  // After שמור / הגש, bring the outcome next to the buttons into view.
  useEffect(() => {
    if (!dailyFeedbackRequested.current || (!dailyError && !dailySuccess)) return;
    dailyFeedbackRequested.current = false;
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    reportActionFeedbackRef.current?.scrollIntoView({
      block: 'nearest',
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
  }, [dailyError, dailySuccess]);

  const handleCreatePost = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setSuccessMessage(null);

    const cleanTitle = title.trim();
    const cleanBody = body.trim();

    if (!cleanTitle || !cleanBody) {
      setFormError('כותרת ותוכן הם שדות חובה.');
      return;
    }

    if (!dbProfile) {
      setFormError('לא נמצא פרופיל משתמש. יש להתחבר מחדש.');
      return;
    }

    setIsSubmitting(true);

    const nextIsPinned = canSeeAll ? isPinned : false;
    const { data: createdPost, error: insertError } = await supabase
      .from('forum_posts')
      .insert({
        title: cleanTitle,
        body: cleanBody,
        author_id: dbProfile.id,
        unit_id: dbProfile.unit_id,
        is_pinned: nextIsPinned,
        metadata: {},
      })
      .select('id,title,body,is_pinned,unit_id')
      .single<{ id: string; title: string; body: string; is_pinned: boolean; unit_id: string | null }>();

    if (insertError || !createdPost) {
      if (insertError) logSupabaseError('Forum post insert failed', insertError);
      setFormError('לא ניתן לפרסם את הפוסט כרגע. בדוק הרשאות או נסה שוב.');
      setIsSubmitting(false);
      return;
    }

    void createAuditLog(supabase, {
      userId: dbProfile.id,
      userName: dbProfile.name,
      userRole: dbProfile.role,
      actionType: 'forum_post_created',
      entityType: 'forum_post',
      entityId: createdPost.id,
      previousValue: null,
      newValue: {
        title: createdPost.title,
        body: createdPost.body,
        is_pinned: createdPost.is_pinned,
        unit_id: createdPost.unit_id,
      },
    });

    setTitle('');
    setBody('');
    setIsPinned(false);
    setSuccessMessage('הפוסט פורסם בהצלחה.');
    setIsSubmitting(false);
    await loadPosts();
  };

  const canEditPost = (post: ForumPostView) => {
    if (!dbProfile) return false;
    if (canSeeAll) return true;
    return post.author_id === dbProfile.id;
  };

  const startEditPost = (post: ForumPostView) => {
    setEditingPostId(post.id);
    setEditPostTitle(post.title);
    setEditPostBody(post.body);
    setEditPostPinned(post.is_pinned);
    setEditPostError(null);
    setSuccessMessage(null);
  };

  const cancelEditPost = () => {
    setEditingPostId(null);
    setEditPostTitle('');
    setEditPostBody('');
    setEditPostPinned(false);
    setEditPostError(null);
  };

  const saveEditedPost = async (post: ForumPostView) => {
    if (!dbProfile || !canEditPost(post)) return;

    const cleanTitle = editPostTitle.trim();
    const cleanBody = editPostBody.trim();

    if (!cleanTitle || !cleanBody) {
      setEditPostError('כותרת ותוכן הם שדות חובה.');
      return;
    }

    setIsSubmitting(true);
    setEditPostError(null);

    const updatePayload = {
      title: cleanTitle,
      body: cleanBody,
      is_pinned: canSeeAll ? editPostPinned : post.is_pinned,
    };

    const { data: updatedRows, error: updateError } = await supabase
      .from('forum_posts')
      .update(updatePayload)
      .eq('id', post.id)
      .select('id');

    if (updateError || !didRowsUpdate(updatedRows)) {
      if (updateError) logSupabaseError('Forum post update failed', updateError);
      setEditPostError('לא ניתן לעדכן את הפוסט כרגע. בדוק הרשאות או נסה שוב.');
      setIsSubmitting(false);
      return;
    }

    void createAuditLog(supabase, {
      userId: dbProfile.id,
      userName: dbProfile.name,
      userRole: dbProfile.role,
      actionType: 'forum_post_updated',
      entityType: 'forum_post',
      entityId: post.id,
      previousValue: {
        title: post.title,
        body: post.body,
        is_pinned: post.is_pinned,
      },
      newValue: updatePayload,
    });

    cancelEditPost();
    setSuccessMessage('הפוסט עודכן בהצלחה.');
    setIsSubmitting(false);
    await loadPosts();
  };

  const createOrOpenOwnReport = async (node: DailyNode) => {
    if (!dbProfile || node.level === 'whatsapp') return;

    const existing = findReportForNode(node);
    if (existing) {
      replaceWithCleanDailyDraft(draftFromReport(existing));
      return;
    }

    setIsDailySaving(true);
    setDailyError(null);
    setDailySuccess(null);

    const selectedOwner = canSeeAll && selectedOwnerId
      ? ownerOptions.find(owner => owner.id === selectedOwnerId)
      : null;

    if (canSeeAll && !node.owned && !selectedOwner) {
      setDailyError('כדי ליצור דיווח למחלקה/גורם שאינו משויך עדיין, בחר משתמש פעיל בשדה "צור דוח עבור משתמש".');
      setIsDailySaving(false);
      return;
    }

    const ownerId = selectedOwner?.id ?? dbProfile.id;
    const ownerUnitId = selectedOwner?.unit_id ?? dbProfile.unit_id;
    const nextReportLevel = canSeeAll ? commanderReportLevel : node.level;
    const nextStaffRole = nextReportLevel === 'staff'
      ? (canSeeAll ? commanderStaffRole : node.staffRole ?? null)
      : null;
    const createdForByCommander = canSeeAll && ownerId !== dbProfile.id;
    const existingForOwner = dailyReports.find(report => (
      report.report_date === selectedDate
      && report.report_level === nextReportLevel
      && report.owner_user_id === ownerId
      && (nextReportLevel === 'staff' ? report.staff_role === nextStaffRole : true)
    ));

    if (existingForOwner) {
      setSelectedNodeId(`report-${existingForOwner.id}`);
      replaceWithCleanDailyDraft(
        draftFromReport(existingForOwner),
        getDailyDraftScope(selectedDate, `report-${existingForOwner.id}`),
      );
      setDailySuccess('דיווח קיים נפתח.');
      setIsDailySaving(false);
      return;
    }

    let createResult;
    try {
      createResult = await withTimeout(supabase
      .from('forum_daily_reports')
      .insert({
        report_date: selectedDate,
        company_unit_id: ownerUnitId,
        platoon_unit_id: nextReportLevel === 'platoon' || nextReportLevel === 'squad' ? ownerUnitId : null,
        squad_unit_id: nextReportLevel === 'squad' ? ownerUnitId : null,
        report_level: nextReportLevel,
        staff_role: nextStaffRole,
        parent_report_id: null,
        created_by: dbProfile.id,
        owner_user_id: ownerId,
        status: 'draft',
        content: emptyReportDraft(),
        summary_text: '',
        whatsapp_text: '',
        metadata: {
          node_id: node.id,
          node_label: node.label,
          ui_gated_scope: true,
          created_for_by_commander: createdForByCommander,
          created_for_user_name: selectedOwner?.name ?? null,
          created_for_user_role: selectedOwner?.role ?? null,
        },
      })
      .select('id,report_date,report_level,staff_role,status,owner_user_id,metadata')
      .single<{ id: string; report_date: string; report_level: ReportLevel; staff_role: StaffRole | null; status: ReportStatus; owner_user_id: string | null; metadata: Record<string, unknown> | null }>());
    } catch (openError) {
      logSupabaseError('Forum daily report create threw', openError);
      setDailyError(actionFailureMessage(openError, 'לא ניתן לפתוח דיווח כרגע. בדוק את החיבור ונסה שוב.'));
      setIsDailySaving(false);
      return;
    }
    const { data: createdReport, error: createError } = createResult;

    if (createError || !createdReport) {
      if (createError) logSupabaseError('Forum daily report create failed', createError);
      if (createError?.code === '23505') {
        setDailyError('כבר קיים דיווח לתאריך הזה. טוען מחדש.');
        await loadDailyReports(selectedDate);
      } else {
        setDailyError('לא ניתן לפתוח דיווח כרגע. בדוק הרשאות או נסה שוב.');
      }
      setIsDailySaving(false);
      return;
    }

    void createAuditLog(supabase, {
      userId: dbProfile.id,
      userName: dbProfile.name,
      userRole: dbProfile.role,
      actionType: 'forum_daily_report_created',
      entityType: 'forum_daily_report',
      entityId: createdReport.id,
      previousValue: null,
      newValue: createdReport,
    });

    setDailySuccess('דיווח יומי נפתח.');
    setIsDailySaving(false);
    await loadDailyReports(selectedDate);
    setSelectedNodeId(`report-${createdReport.id}`);
  };

  // submit: the day's report has no row yet (it opened filled from the
  // previous report, "העתק מאתמול") and the user pressed "הגש" — create it
  // already submitted, in one step, instead of making them save first.
  // מחלקה 2, 14.12.2026: "שמור" did nothing on an iPhone — for 20 minutes no
  // save request left the phone, while the rest of the page kept talking to
  // the server. A save stopped by one of the checks below showed its reason
  // only at the top of the page, far above the buttons at the bottom of a long
  // form, and one check stopped without a word. Every stop now says why next
  // to the buttons, and is recorded in the audit log so the next report can be
  // traced to the check that fired.
  const blockDailySave = (reason: DailySaveBlockReason, message: string) => {
    setDailyError(message);
    recordSaveBlocked(reason);
  };

  function recordSaveBlocked(reason: DailySaveBlockReason, serverCode: string | null = null, serverMessage: string | null = null) {
    if (!dbProfile) return;
    void createAuditLog(supabase, {
      userId: dbProfile.id,
      userName: dbProfile.name,
      userRole: dbProfile.role,
      actionType: 'forum_daily_report_save_blocked',
      entityType: 'forum_daily_report',
      entityId: selectedReport?.id ?? dbProfile.id,
      previousValue: null,
      newValue: {
        reason,
        server_code: serverCode,
        server_message: serverMessage,
        report_date: selectedDate,
        node_id: selectedNodeId,
        node_level: selectedNode?.level ?? null,
        has_report: Boolean(selectedReport),
        hydrated_scope: hydratedDailyDraftScope.current,
        selected_scope: selectedDailyDraftScope,
      },
    });
  }

  // Runs before any save or submit leaves the page. Returns false (with the
  // reason shown by the buttons) when it must not go ahead.
  const checkDailySaveAllowed = () => {
    dailyFeedbackRequested.current = true;
    if (!dbProfile) {
      setDailyError('הפרופיל שלך עוד נטען. חכה כמה שניות ונסה שוב.');
      return false;
    }
    if (dailySaveInFlight.current) {
      blockDailySave('save_in_flight', 'שמירה קודמת עוד לא הסתיימה. חכה כמה שניות ונסה שוב.');
      return false;
    }
    if (!selectedNode || selectedNode.level === 'whatsapp' || !canMutateDailyDraft({
      selectedNodeExists: Boolean(selectedNode),
      hydratedScope: hydratedDailyDraftScope.current,
      selectedScope: selectedDailyDraftScope,
    })) {
      blockDailySave(
        selectedNode ? 'scope_mismatch' : 'node_unavailable',
        selectedNode ? mismatchedDailyDraftMessage : unavailableDailyDraftMessage,
      );
      return false;
    }
    return true;
  };

  const saveSelectedReport = async (options: { submit?: boolean } = {}) => {
    if (!checkDailySaveAllowed() || !dbProfile || !selectedNode || selectedNode.level === 'whatsapp') return;

    dailySaveInFlight.current = true;
    setIsDailySaving(true);
    setDailyError(null);
    setDailySuccess(null);
    const draftToSave = snapshotDraftFields(reportDraftRef.current, reportDraftFields);

    try {
      if (!selectedReport) {
        if (!canUseDraftFormForSelectedNode) {
          blockDailySave('no_owner_mapping', 'נדרש שיוך משתמש לפני פתיחת דוח לגורם הזה.');
          recordDailyDraftSave(draftToSave, false);
          return;
        }

        const nextReportLevel = selectedNode.level;
        const nextStaffRole = nextReportLevel === 'staff' ? selectedNode.staffRole ?? null : null;
        const ownerId = selectedNode.ownerUserId ?? dbProfile.id;
        const ownerUnitId = selectedNode.unitId ?? dbProfile.unit_id;
        const selectedOwner = selectedNode.ownerUserId
          ? ownerOptions.find(owner => owner.id === selectedNode.ownerUserId) ?? null
          : null;
        const createdForByCommander = ownerId !== dbProfile.id;
        const updatePayload = {
          content: draftToSave,
          status: (options.submit ? 'submitted' : 'in_progress') as ReportStatus,
          summary_text: selectedNode.level === 'staff' ? draftToSave.notes : draftToSave.personal_note || draftToSave.company_summary,
          whatsapp_text: selectedNode.level === 'company' ? generateWhatsappText('detailed') : null,
        };

        const { data: createdReport, error: createError } = await withTimeout(supabase
          .from('forum_daily_reports')
          .insert({
            report_date: selectedDate,
            company_unit_id: ownerUnitId,
            platoon_unit_id: nextReportLevel === 'platoon' || nextReportLevel === 'squad' ? ownerUnitId : null,
            squad_unit_id: nextReportLevel === 'squad' ? ownerUnitId : null,
            report_level: nextReportLevel,
            staff_role: nextStaffRole,
            parent_report_id: null,
            created_by: dbProfile.id,
            owner_user_id: ownerId,
            status: updatePayload.status,
            content: updatePayload.content,
            summary_text: updatePayload.summary_text,
            whatsapp_text: updatePayload.whatsapp_text,
            metadata: {
              node_id: selectedNode.id,
              node_label: selectedNode.label,
              created_from_draft_form: true,
              ui_gated_scope: true,
              created_for_by_commander: createdForByCommander,
              created_for_user_name: selectedOwner?.name ?? null,
              created_for_user_role: selectedOwner?.role ?? null,
            },
          })
          .select('id,report_date,company_unit_id,platoon_unit_id,squad_unit_id,report_level,staff_role,parent_report_id,created_by,owner_user_id,status,content,summary_text,whatsapp_text,metadata,created_at,updated_at')
          .single<DailyReportRow>());

        if (createError || !createdReport) {
          if (createError) logSupabaseError('Forum daily report draft create failed', createError);
          recordDailyDraftSave(draftToSave, false);
          if (createError?.code === '23505') {
            // The report already exists: made on another device, by the
            // מ״פ's publish (carry-forward), or by an earlier save that timed
            // out but landed. Load it; the typed text stays in the form, and
            // the next "שמור" writes it into that report.
            await loadDailyReports(selectedDate);
            setDailyError('כבר יש לך דוח לתאריך הזה (נוצר במכשיר אחר או ע״י המ״פ). הטקסט שכתבת נשאר בטופס — לחץ שוב שמור כדי לשמור אותו לתוך הדוח.');
            return;
          }
          setDailyError(await saveFailureMessage(createError, 'לא ניתן לשמור את הטיוטה כרגע. בדוק את החיבור ונסה שוב.'));
          return;
        }

        void createAuditLog(supabase, {
          userId: dbProfile.id,
          userName: dbProfile.name,
          userRole: dbProfile.role,
          actionType: 'forum_daily_report_created',
          entityType: 'forum_daily_report',
          entityId: createdReport.id,
          previousValue: null,
          newValue: createdReport,
        });
        if (options.submit) {
          void createAuditLog(supabase, {
            userId: dbProfile.id,
            userName: dbProfile.name,
            userRole: dbProfile.role,
            actionType: 'forum_daily_report_submitted',
            entityType: 'forum_daily_report',
            entityId: createdReport.id,
            previousValue: null,
            newValue: { status: 'submitted' },
          });
        }

        recordDailyDraftSave(draftToSave, true);
        setSelectedNodeId(selectedNode.id);
        setDailySuccess(options.submit ? 'הדיווח הוגש' : savedNotSubmittedMessage);
        try {
          await loadDailyReports(selectedDate);
        } catch (refreshError) {
          logSupabaseError('Forum daily reports refresh after create failed', refreshError);
          setDailyError('הטיוטה נשמרה, אך רענון הנתונים נכשל. נסה לרענן שוב.');
        }
        return;
      }

      const updatePayload = {
        content: draftToSave,
        status: selectedReport.status === 'draft' ? 'in_progress' : selectedReport.status,
        summary_text: selectedNode.level === 'staff' ? draftToSave.notes : draftToSave.personal_note || draftToSave.company_summary,
        whatsapp_text: selectedNode.level === 'company' ? generateWhatsappText('detailed') : selectedReport.whatsapp_text,
      };

      const contentChanges: Record<string, { base: unknown; next: unknown }> = {};
      for (const field of reportDraftFields) {
        contentChanges[field] = {
          base: (selectedReport.content as Record<string, unknown>)[field],
          next: (draftToSave as Record<string, unknown>)[field],
        };
      }

      if (!navigator.onLine) {
        // ponytail: the offline replay only carries `content` (the actual
        // report text — the part that must never be lost). status/
        // summary_text/whatsapp_text are derived display fields that get
        // recomputed on the next successful online save anyway, so a
        // temporarily-stale status badge until reconnect is an acceptable
        // trade for not having to thread three extra fields through the
        // generic per-table sync config.
        await enqueueWrite({
          table: 'forum_daily_reports',
          rowId: selectedReport.id,
          baseUpdatedAt: selectedReport.updated_at,
          changes: contentChanges,
          baseSnapshot: selectedReport.content as unknown as Record<string, unknown>,
          authorUserId: dbProfile.id,
        });
        setPendingSyncCount(await pendingWriteCount(dbProfile.id));
        const optimisticContent = { ...selectedReport.content, ...draftToSave };
        const optimisticReports = dailyReports.map(report =>
          report.id === selectedReport.id ? { ...report, content: optimisticContent } : report,
        );
        setDailyReports(optimisticReports);
        void cacheSet(`forum:reports:${dbProfile.id}:${selectedDate}`, optimisticReports);
        recordDailyDraftSave(draftToSave, true);
        setDailySuccess('אין רשת — הדיווח יישמר אוטומטית כשהחיבור יחזור.');
        return;
      }

      let writeResult: HierarchyWriteResult;
      try {
        writeResult = await withTimeout(writeWithHierarchyResolution({
          supabase,
          table: 'forum_daily_reports',
          id: selectedReport.id,
          baseUpdatedAt: selectedReport.updated_at,
          changes: contentChanges,
          selectColumns: 'content,status,updated_by',
          extractFields: (row) => (row.content as Record<string, unknown>) ?? {},
          buildPayload: (fields, currentRow) => ({
            content: { ...selectedReport.content, ...fields },
            status: advanceReportStatus(currentRow ? currentRow.status : selectedReport.status, 'in_progress'),
            summary_text: updatePayload.summary_text,
            whatsapp_text: updatePayload.whatsapp_text,
          }),
          currentUserId: dbProfile.id,
        }));
      } catch (updateError) {
        logSupabaseError('Forum daily report update failed', updateError);
        recordDailyDraftSave(draftToSave, false);
        setDailyError(await saveFailureMessage(updateError, 'לא ניתן לשמור את הדיווח כרגע. בדוק את החיבור ונסה שוב.'));
        return;
      }

      if (writeResult.status === 'merged' && writeResult.overriddenFields.length > 0) {
        setDailyError(`חלק מהשדות (${writeResult.overriddenFields.join(', ')}) עודכנו במקביל על ידי מפקד/ת בכיר/ה יותר ולא נשמרו מהעריכה שלך — שאר השינויים נשמרו.`);
      }

      void createAuditLog(supabase, {
        userId: dbProfile.id,
        userName: dbProfile.name,
        userRole: dbProfile.role,
        actionType: 'forum_daily_report_updated',
        entityType: 'forum_daily_report',
        entityId: selectedReport.id,
        previousValue: {
          status: selectedReport.status,
          content: selectedReport.content,
        },
        newValue: updatePayload,
      });

      recordDailyDraftSave(draftToSave, true);
      if (writeResult.status !== 'merged' || writeResult.overriddenFields.length === 0) {
        setDailySuccess(selectedReport.status === 'submitted' ? 'הדיווח נשמר' : savedNotSubmittedMessage);
      }
      try {
        await loadDailyReports(selectedDate);
      } catch (refreshError) {
        logSupabaseError('Forum daily reports refresh after save failed', refreshError);
        setDailyError('הדיווח נשמר, אך רענון הנתונים נכשל. נסה לרענן שוב.');
      }
    } catch (saveError) {
      logSupabaseError('Forum daily report save threw', saveError);
      recordDailyDraftSave(draftToSave, false);
      setDailyError(await saveFailureMessage(saveError, 'לא ניתן לשמור את הדיווח כרגע. בדוק את החיבור ונסה שוב.'));
      // A save that timed out may still land: pick up a row it created.
      if (saveError instanceof SaveTimeoutError) void loadDailyReports(selectedDate);
    } finally {
      dailySaveInFlight.current = false;
      setIsDailySaving(false);
    }
  };

  const submitSelectedReport = async () => {
    if (!checkDailySaveAllowed() || !dbProfile || !selectedNode || selectedNode.level === 'whatsapp') return;
    // מחלקה 2, 09-14.12.2026: the form opens filled from the previous report,
    // and one tap on "הגש" sent that report up again word for word — three
    // times, the last one deleted half a minute later. Ask before submitting
    // a report nobody changed.
    if (
      pendingCarryOver
      && !isDraftDirty(
        snapshotDraftFields(reportDraftRef.current, carryOverContentKeys),
        snapshotDraftFields(sanitizeReportContent(emptyReportDraft(), pendingCarryOver.content ?? {}), carryOverContentKeys),
        carryOverContentKeys,
      )
      && !window.confirm(`הדוח זהה לגמרי לדוח של ${formatSelectedDate(pendingCarryOver.report_date)} — לא שינית בו כלום. להגיש אותו ככה?\n\nכדי לעדכן: לחץ ביטול, ערוך את מה שהשתנה ואז הגש.`)
    ) {
      // Cancelling used to leave the page as it was, without a word.
      blockDailySave('identical_cancelled', 'הדוח לא הוגש. ערוך את מה שהשתנה ולחץ שוב "הגש לדרג הבא", או אשר בחלון כדי להגיש אותו כמו שהוא.');
      return;
    }

    // 06.12.2026: a report that opened filled from the previous one has no
    // row yet. "הגש" used to do nothing here (and was not even shown), so a
    // מ״מ who filled it in had no way to submit without pressing "שמור" first.
    if (!selectedReport) {
      await saveSelectedReport({ submit: true });
      return;
    }

    dailySaveInFlight.current = true;
    setIsDailySaving(true);
    setDailyError(null);
    setDailySuccess(null);
    const draftToSubmit = snapshotDraftFields(reportDraftRef.current, reportDraftFields);

    // Submitting used to write `content: draftToSubmit` wholesale, which threw
    // away anything a concurrent editor had changed since this draft was
    // loaded — and the מ״פ can edit a subordinate's report, so that is a real
    // path, not a theoretical one. It now goes through the same resolver the
    // save path above uses: per-field, rank-decided in the database, and an
    // unidentifiable other editor wins by default rather than being silently
    // overwritten.
    //
    // `base` is the value this draft was loaded with, `next` is what the user
    // is submitting. A field the user never touched has base === next and so
    // cannot conflict with anyone.
    const contentChanges: Record<string, { base: unknown; next: unknown }> = {};
    for (const field of reportDraftFields) {
      contentChanges[field] = {
        base: (selectedReport.content as Record<string, unknown>)[field],
        next: (draftToSubmit as Record<string, unknown>)[field],
      };
    }

    try {
      const writeResult = await withTimeout(writeWithHierarchyResolution({
        supabase,
        table: 'forum_daily_reports',
        id: selectedReport.id,
        baseUpdatedAt: selectedReport.updated_at,
        changes: contentChanges,
        selectColumns: 'content,status,updated_by',
        extractFields: (row) => (row.content as Record<string, unknown>) ?? {},
        buildPayload: (fields, currentRow) => ({
          content: { ...selectedReport.content, ...fields },
          status: advanceReportStatus(currentRow ? currentRow.status : selectedReport.status, 'submitted'),
        }),
        currentUserId: dbProfile.id,
      }));

      if (writeResult.status === 'merged' && writeResult.overriddenFields.length > 0) {
        setDailyError(`הדיווח הוגש, אך חלק מהשדות (${writeResult.overriddenFields.join(', ')}) עודכנו במקביל על ידי מפקד/ת בכיר/ה יותר ולא נשמרו מההגשה שלך — שאר השינויים נשמרו.`);
      }

      void createAuditLog(supabase, {
        userId: dbProfile.id,
        userName: dbProfile.name,
        userRole: dbProfile.role,
        actionType: 'forum_daily_report_submitted',
        entityType: 'forum_daily_report',
        entityId: selectedReport.id,
        previousValue: { status: selectedReport.status },
        newValue: { status: 'submitted' },
      });

      recordDailyDraftSave(draftToSubmit, true);
      setDailySuccess('הדיווח הוגש');
      try {
        await loadDailyReports(selectedDate);
      } catch (refreshError) {
        logSupabaseError('Forum daily reports refresh after submit failed', refreshError);
        setDailyError('הדיווח הוגש, אך רענון הנתונים נכשל. נסה לרענן שוב.');
      }
    } catch (submitError) {
      logSupabaseError('Forum daily report submit threw', submitError);
      recordDailyDraftSave(draftToSubmit, false);
      setDailyError(await saveFailureMessage(submitError, 'לא ניתן להגיש את הדיווח כרגע. בדוק את החיבור ונסה שוב.'));
    } finally {
      dailySaveInFlight.current = false;
      setIsDailySaving(false);
    }
  };

  const carryForwardClosedReport = async (sourceReport: DailyReportRow): Promise<void> => {
    if (!dbProfile || !sourceReport.owner_user_id) return;

    const nextDate = shiftDateString(sourceReport.report_date, 1);

    const sourceMetadata = sourceReport.metadata ?? {};
    const carriedMetadata: Record<string, unknown> = {
      carried_forward_from_report_id: sourceReport.id,
      carried_forward_from_date: sourceReport.report_date,
      carried_forward_created_at: new Date().toISOString(),
    };
    if (typeof sourceMetadata.node_id === 'string') carriedMetadata.node_id = sourceMetadata.node_id;
    if (typeof sourceMetadata.node_label === 'string') carriedMetadata.node_label = sourceMetadata.node_label;
    if (sourceMetadata.ui_gated_scope !== undefined) carriedMetadata.ui_gated_scope = sourceMetadata.ui_gated_scope;

    const { data: carriedReport, error: carryError } = await supabase
      .from('forum_daily_reports')
      .insert({
        report_date: nextDate,
        company_unit_id: sourceReport.company_unit_id,
        platoon_unit_id: sourceReport.platoon_unit_id,
        squad_unit_id: sourceReport.squad_unit_id,
        report_level: sourceReport.report_level,
        staff_role: sourceReport.staff_role,
        parent_report_id: null,
        created_by: dbProfile.id,
        owner_user_id: sourceReport.owner_user_id,
        status: 'draft',
        content: sourceReport.content,
        summary_text: sourceReport.summary_text,
        whatsapp_text: null,
        metadata: carriedMetadata,
      })
      .select('id')
      .single<{ id: string }>();

    if (carryError) {
      // 23505 = unique(report_date, report_level, owner_user_id): a next-day report already
      // exists. Never overwrite it; skip silently. Other errors are logged best-effort only.
      if (carryError.code !== '23505') {
        logSupabaseError('Forum daily report carry-forward failed', carryError);
      }
      return;
    }

    void createAuditLog(supabase, {
      userId: dbProfile.id,
      userName: dbProfile.name,
      userRole: dbProfile.role,
      actionType: 'forum_daily_report_carried_forward',
      entityType: 'forum_daily_report',
      entityId: carriedReport?.id ?? sourceReport.id,
      previousValue: {
        source_report_id: sourceReport.id,
        source_date: sourceReport.report_date,
      },
      newValue: {
        new_report_id: carriedReport?.id ?? null,
        target_date: nextDate,
        owner_user_id: sourceReport.owner_user_id,
        report_level: sourceReport.report_level,
      },
    });
  };

  const closeSelectedReport = async () => {
    if (!selectedReport || !dbProfile || !canSeeAll) return;

    setIsDailySaving(true);
    setDailyError(null);
    setDailySuccess(null);

    let closeResult;
    try {
      closeResult = await withTimeout(supabase
        .from('forum_daily_reports')
        .update({ status: 'closed' })
        .eq('id', selectedReport.id)
        .select('id'));
    } catch (closeFailure) {
      logSupabaseError('Forum daily report close threw', closeFailure);
      setDailyError(actionFailureMessage(closeFailure, 'לא ניתן לסגור את הדיווח כרגע. נסה שוב.'));
      setIsDailySaving(false);
      return;
    }
    const { data: closedRows, error: closeError } = closeResult;

    if (closeError || !didRowsUpdate(closedRows)) {
      if (closeError) logSupabaseError('Forum daily report close failed', closeError);
      setDailyError('לא ניתן לסגור את הדיווח. ייתכן שאין לך הרשאה לכך.');
      setIsDailySaving(false);
      return;
    }

    void createAuditLog(supabase, {
      userId: dbProfile.id,
      userName: dbProfile.name,
      userRole: dbProfile.role,
      actionType: 'forum_daily_report_closed',
      entityType: 'forum_daily_report',
      entityId: selectedReport.id,
      previousValue: { status: selectedReport.status },
      newValue: { status: 'closed' },
    });

    // Auto carry-forward: create tomorrow's draft for the same owner. Fire-and-forget and
    // best-effort only — close must never wait on it, and a rollover failure must never make
    // the close itself appear to fail. The helper handles all of its own errors internally.
    void carryForwardClosedReport(selectedReport).catch(carryError => {
      logSupabaseError('Forum daily report carry-forward threw', carryError);
    });

    setDailySuccess('הדיווח נסגר');
    setIsDailySaving(false);
    await loadDailyReports(selectedDate);
  };

  const reopenSelectedReport = async () => {
    if (!selectedReport || !dbProfile || !canReopenSelectedReport) return;

    setIsDailySaving(true);
    setDailyError(null);
    setDailySuccess(null);

    let reopenResult;
    try {
      reopenResult = await withTimeout(supabase
        .from('forum_daily_reports')
        .update({ status: 'in_progress' })
        .eq('id', selectedReport.id)
        .select('id'));
    } catch (reopenFailure) {
      logSupabaseError('Forum daily report reopen threw', reopenFailure);
      setDailyError(actionFailureMessage(reopenFailure, 'לא ניתן לפתוח את נעילת הדיווח כרגע. נסה שוב.'));
      setIsDailySaving(false);
      return;
    }
    const { data: reopenedRows, error: reopenError } = reopenResult;

    if (reopenError || !didRowsUpdate(reopenedRows)) {
      if (reopenError) logSupabaseError('Forum daily report reopen failed', reopenError);
      setDailyError('לא ניתן לפתוח את נעילת הדיווח. ייתכן שאין לך הרשאה לכך.');
      setIsDailySaving(false);
      return;
    }

    void createAuditLog(supabase, {
      userId: dbProfile.id,
      userName: dbProfile.name,
      userRole: dbProfile.role,
      actionType: 'forum_daily_report_reopened',
      entityType: 'forum_daily_report',
      entityId: selectedReport.id,
      previousValue: { status: selectedReport.status },
      newValue: {
        previous_status: 'closed',
        status: 'in_progress',
        reopened_by: dbProfile.id,
      },
    });

    setDailySuccess('נעילת הדיווח נפתחה');
    setIsDailySaving(false);
    await loadDailyReports(selectedDate);
  };

  const returnSelectedReport = async () => {
    if (!selectedReport || !dbProfile || !canSeeAll || selectedReport.status !== 'submitted') return;

    setIsDailySaving(true);
    setDailyError(null);
    setDailySuccess(null);

    const updatePayload = {
      status: 'in_progress' as ReportStatus,
      metadata: {
        ...(selectedReport.metadata ?? {}),
        returned_note: 'הוחזר לדרג מטה ע״י מפקד',
        returned_by: dbProfile.id,
        returned_by_name: dbProfile.name,
        returned_from_status: selectedReport.status,
        returned_at: new Date().toISOString(),
      },
    };

    let returnResult;
    try {
      returnResult = await withTimeout(supabase
        .from('forum_daily_reports')
        .update(updatePayload)
        .eq('id', selectedReport.id)
        .select('id'));
    } catch (returnFailure) {
      logSupabaseError('Forum daily report return threw', returnFailure);
      setDailyError(actionFailureMessage(returnFailure, 'לא ניתן להחזיר את הדיווח לדרג מטה כרגע. נסה שוב.'));
      setIsDailySaving(false);
      return;
    }
    const { data: returnedRows, error: returnError } = returnResult;

    if (returnError || !didRowsUpdate(returnedRows)) {
      if (returnError) logSupabaseError('Forum daily report return failed', returnError);
      setDailyError('לא ניתן להחזיר את הדיווח לדרג מטה. ייתכן שאין לך הרשאה לכך.');
      setIsDailySaving(false);
      return;
    }

    void createAuditLog(supabase, {
      userId: dbProfile.id,
      userName: dbProfile.name,
      userRole: dbProfile.role,
      actionType: 'forum_daily_report_updated',
      entityType: 'forum_daily_report',
      entityId: selectedReport.id,
      previousValue: { status: selectedReport.status },
      newValue: {
        status: 'in_progress',
        returned_note: 'הוחזר לדרג מטה ע״י מפקד',
        returned_by: dbProfile.id,
      },
    });

    setDailySuccess('הדיווח הוחזר לדרג מטה');
    setIsDailySaving(false);
    await loadDailyReports(selectedDate);
  };

  const deleteSelectedReport = async () => {
    if (!selectedReport || !dbProfile || !canDeleteSelectedReport) return;
    setReportPendingDelete(selectedReport);
  };

  const confirmDeleteSelectedReport = async () => {
    const target = reportPendingDelete;
    if (!target || !dbProfile || !canMutateReport(target)) { setReportPendingDelete(null); return; }
    setReportPendingDelete(null);

    setIsDailySaving(true);
    setDailyError(null);
    setDailySuccess(null);

    const deletedReportSnapshot = {
      id: target.id,
      report_level: target.report_level,
      owner_user_id: target.owner_user_id,
      created_by: target.created_by,
      status: target.status,
      report_date: target.report_date,
      staff_role: target.staff_role,
      metadata: target.metadata,
    };

    // A DELETE filtered out by RLS returns 204 with no error — verified
    // against the live API — so `deleteError` alone cannot tell a real
    // deletion from a denied one. Without .select('id') this reported
    // success, wrote an audit log for a deletion that never happened, and
    // dropped the row from the screen until the next refresh brought it back.
    let deleteResult;
    try {
      deleteResult = await withTimeout(supabase
        .from('forum_daily_reports')
        .delete()
        .eq('id', target.id)
        .select('id'));
    } catch (deleteFailure) {
      logSupabaseError('Forum daily report delete threw', deleteFailure);
      setDailyError(actionFailureMessage(deleteFailure, 'לא ניתן למחוק את הדיווח כרגע. נסה שוב.'));
      setIsDailySaving(false);
      return;
    }
    const { data: deletedRows, error: deleteError } = deleteResult;

    if (deleteError || !didRowsUpdate(deletedRows)) {
      if (deleteError) logSupabaseError('Forum daily report delete failed', deleteError);
      setDailyError('לא ניתן למחוק את הדיווח כרגע. ייתכן שאין לך הרשאה למחוק אותו.');
      setIsDailySaving(false);
      return;
    }

    void createAuditLog(supabase, {
      userId: dbProfile.id,
      userName: dbProfile.name,
      userRole: dbProfile.role,
      actionType: 'forum_daily_report_deleted',
      entityType: 'forum_daily_report',
      entityId: target.id,
      previousValue: deletedReportSnapshot,
      newValue: null,
    });

    setDailyReports(current => current.filter(report => report.id !== target.id));
    // A deleted report opens empty next time, not refilled from the previous
    // one (מחלקה 2 deleted to start over and got the same text back). The
    // "העתק מהדוח הקודם" button still offers the copy.
    const deletedScope = hydratedDailyDraftScope.current ?? selectedDailyDraftScope;
    setDismissedCarryOverScopes(current => new Set(current).add(deletedScope));
    setSelectedNodeId(canSeeAll ? 'whatsapp' : 'own-report');
    replaceWithCleanDailyDraft(emptyReportDraft());
    setDailySuccess('הדוח נמחק.');
    setIsDailySaving(false);
    await loadDailyReports(selectedDate);
  };

  const updateDraft = (field: ReportDraftTextField, value: string, markCompanyManualEdit = false) => {
    setReportDraft(current => {
      const nextDraft = {
        ...current,
        [field]: value,
        ...(markCompanyManualEdit ? { company_report_manually_edited: true } : {}),
      } as ReportDraft;
      reportDraftRef.current = nextDraft;
      return nextDraft;
    });
  };

  // Same as updateDraft, but on the company report it also flags a manual edit so a later
  // "רענן מהדוחות" asks for confirmation before overwriting the commander's changes.
  const handleStructuredFieldChange = (field: ReportDraftTextField, value: string) => {
    updateDraft(field, value, selectedNode?.level === 'company');
  };

  // ---- Company structured report (ריכוז פלוגתי בפורמט דוח מ״מ) --------------------------
  const buildCompanyReportInput = (): CompanyReportInput => ({
    reports: dailyReports,
    formattedDate: formatSelectedDate(selectedDate),
    platoons: platoonNodes.map((platoon, index) => ({
      number: index + 1,
      label: platoon.label,
      ownerUserId: findPlatoonSummaryOwner(ownerOptions, platoon.label)?.id ?? null,
    })),
    staff: staffNodes.map(staff => ({ role: staff.id, label: staff.label })),
  });

  // Snapshot the whole company structured form (aggregated + manual fields) for a merge-safe
  // write — used when publishing so the closed company report holds the final structured data.
  const companyContentPatchFromDraft = (): Record<string, unknown> => ({
    present_count: reportDraft.present_count,
    total_count: reportDraft.total_count,
    personnel: reportDraft.personnel,
    readiness: reportDraft.readiness,
    welfare: reportDraft.welfare,
    medical: reportDraft.medical,
    safety: reportDraft.safety,
    discipline: reportDraft.discipline,
    logistics: reportDraft.logistics,
    personal_requests: reportDraft.personal_requests,
    plan_vs_actual: reportDraft.plan_vs_actual,
    next_actions: reportDraft.next_actions,
    network_and_knowledge: reportDraft.network_and_knowledge,
    daily_lessons: reportDraft.daily_lessons,
    personal_note: reportDraft.personal_note,
    commander_closing: reportDraft.commander_closing,
    commander_opening: reportDraft.commander_opening,
    company_summary: reportDraft.company_summary,
    tomorrow_schedule: reportDraft.tomorrow_schedule,
    parallel_schedule: reportDraft.parallel_schedule,
    company_report_manually_edited: reportDraft.company_report_manually_edited,
  });

  // Every write to the company report content is a safe merge ({ ...existing, ...patch }) so
  // commander_opening / tomorrow_schedule / parallel_schedule / commander_closing /
  // company_summary are never overwritten. Creates the row on first use if missing.
  const persistCompanyReportContent = async (
    patch: Record<string, unknown>,
    auditAction: AuditActionType,
  ): Promise<DailyReportRow | null> => {
    if (!dbProfile || !canSeeAll) {
      setDailyError('רק מפקד יכול לבנות ולשמור את הדוח הפלוגתי.');
      return null;
    }

    if (companyReport) {
      const nextContent = { ...companyReport.content, ...patch };
      const patchChanges: Record<string, { base: unknown; next: unknown }> = {};
      for (const key of Object.keys(patch)) {
        patchChanges[key] = {
          base: (companyReport.content as Record<string, unknown>)[key],
          next: (patch as Record<string, unknown>)[key],
        };
      }

      let writeResult: HierarchyWriteResult;
      try {
        writeResult = await withTimeout(writeWithHierarchyResolution({
          supabase,
          table: 'forum_daily_reports',
          id: companyReport.id,
          baseUpdatedAt: companyReport.updated_at,
          changes: patchChanges,
          selectColumns: 'content,updated_by',
          extractFields: (row) => (row.content as Record<string, unknown>) ?? {},
          buildPayload: (fields) => ({ content: { ...companyReport.content, ...fields } }),
          currentUserId: dbProfile.id,
        }));
      } catch (updateError) {
        logSupabaseError('Forum company report save failed', updateError);
        setDailyError(await saveFailureMessage(updateError, 'לא ניתן לשמור את הדוח הפלוגתי כרגע. בדוק את החיבור ונסה שוב.'));
        return null;
      }
      if (writeResult.status === 'merged' && writeResult.overriddenFields.length > 0) {
        setDailyError(`חלק מהשדות (${writeResult.overriddenFields.join(', ')}) בדוח הפלוגתי עודכנו במקביל על ידי מפקד/ת בכיר/ה יותר ולא נשמרו — שאר השינויים נשמרו.`);
      }
      void createAuditLog(supabase, {
        userId: dbProfile.id,
        userName: dbProfile.name,
        userRole: dbProfile.role,
        actionType: auditAction,
        entityType: 'forum_daily_report',
        entityId: companyReport.id,
        previousValue: { company_report_keys: Object.keys(patch) },
        newValue: patch,
      });
      const updated: DailyReportRow = { ...companyReport, content: nextContent };
      await loadDailyReports(selectedDate);
      return updated;
    }

    // No company report yet — create one, preserving any company fields the commander
    // has already typed in the structured form (reportDraft) and merging the patch on top.
    const baseContent = { ...emptyReportDraft(), ...reportDraft, ...patch };
    let companyCreateResult;
    try {
      companyCreateResult = await withTimeout(supabase
      .from('forum_daily_reports')
      .insert({
        report_date: selectedDate,
        company_unit_id: dbProfile.unit_id,
        platoon_unit_id: null,
        squad_unit_id: null,
        report_level: 'company',
        staff_role: null,
        parent_report_id: null,
        created_by: dbProfile.id,
        owner_user_id: dbProfile.id,
        status: 'in_progress',
        content: baseContent,
        summary_text: typeof baseContent.company_summary === 'string' ? baseContent.company_summary : '',
        whatsapp_text: null,
        metadata: {
          node_id: 'company-summary',
          node_label: 'סיכום פלוגתי',
          ui_gated_scope: true,
          company_report: true,
        },
      })
      .select('id,report_date,company_unit_id,platoon_unit_id,squad_unit_id,report_level,staff_role,parent_report_id,created_by,owner_user_id,status,content,summary_text,whatsapp_text,metadata,created_at,updated_at')
      .single<DailyReportRow>());
    } catch (companyCreateFailure) {
      logSupabaseError('Forum company report create threw', companyCreateFailure);
      setDailyError(await saveFailureMessage(companyCreateFailure, 'לא ניתן ליצור את הדוח הפלוגתי כרגע. בדוק את החיבור ונסה שוב.'));
      return null;
    }
    const { data: created, error: createError } = companyCreateResult;

    if (createError || !created) {
      if (createError) logSupabaseError('Forum company report create failed', createError);
      setDailyError('לא ניתן ליצור את הדוח הפלוגתי כרגע. בדוק הרשאות או נסה שוב.');
      return null;
    }

    void createAuditLog(supabase, {
      userId: dbProfile.id,
      userName: dbProfile.name,
      userRole: dbProfile.role,
      actionType: auditAction,
      entityType: 'forum_daily_report',
      entityId: created.id,
      previousValue: null,
      newValue: { created: true, company_report_keys: Object.keys(patch) },
    });

    await loadDailyReports(selectedDate);
    return created;
  };

  // Build/refresh: fill the structured company form from the platoon reports. Pure aggregation
  // only — numbers summed, text fields rolled up per platoon. Fills the form in place (no DB
  // write); the manual fields (דגשי מ״פ + the schedule/narrative block) are left untouched, and
  // the commander reviews and persists with the normal "שמור".
  const applyCompanyAggregation = () => {
    if (isCompanyReportLocked) return;
    const result = aggregateCompanyStructured(buildCompanyReportInput());
    setReportDraft(current => {
      const nextDraft = {
        ...current,
        ...result.fields,
        company_report_manually_edited: false,
      };
      reportDraftRef.current = nextDraft;
      return nextDraft;
    });
    setCompanyGeneratedAt(new Date().toISOString());
    setCompanyReportWarnings(result.warnings);
    setDailyError(null);
    setDailySuccess('הריכוז הפלוגתי עודכן מהדיווחים. בדוק/ערוך לפי הצורך ואז שמור.');
  };

  const handleBuildCompanyReport = () => {
    if (isCompanyReportLocked) return;
    // Guard the commander's manual edits: never silently overwrite an edited form.
    if (reportDraftRef.current.company_report_manually_edited) {
      setShowCompanyRefreshConfirm(true);
      return;
    }
    applyCompanyAggregation();
  };

  const confirmCompanyRefresh = () => {
    setShowCompanyRefreshConfirm(false);
    applyCompanyAggregation();
  };

  // Publish & close the whole daily forum: save the final draft, bulk-close every report for
  // the day that is not already closed, then best-effort carry each closed report forward to a
  // next-day draft (reusing the existing carryForwardClosedReport). Single-report close/reopen
  // are untouched; there is no "reopen the whole forum" — reopen stays per-report.
  const publishAndCloseForum = async () => {
    if (!dbProfile || !canPublishForum) return;

    setIsCompanyReportBusy(true);
    setIsDailySaving(true);
    setDailyError(null);
    setDailySuccess(null);

    // 1) Persist the current structured company form so the closed report holds the final data.
    const savedCompany = await persistCompanyReportContent(
      companyContentPatchFromDraft(),
      'forum_company_report_saved',
    );

    if (!savedCompany) {
      setIsCompanyReportBusy(false);
      setIsDailySaving(false);
      setShowCompanyPublishConfirm(false);
      return;
    }
    recordDailyDraftSave(snapshotDraftFields(reportDraftRef.current, reportDraftFields), true);

    // 2) Bulk-close every still-open report for this date (RLS limits this to permitted rows).
    let publishCloseResult;
    try {
      publishCloseResult = await withTimeout(supabase
        .from('forum_daily_reports')
        .update({ status: 'closed' })
        .eq('report_date', selectedDate)
        .neq('status', 'closed')
        .select('id,report_date,company_unit_id,platoon_unit_id,squad_unit_id,report_level,staff_role,parent_report_id,created_by,owner_user_id,status,content,summary_text,whatsapp_text,metadata,created_at,updated_at'));
    } catch (publishFailure) {
      logSupabaseError('Forum daily forum publish bulk-close threw', publishFailure);
      setDailyError(actionFailureMessage(publishFailure, 'לא ניתן לסגור את כל דוחות היום כרגע. נסה שוב.'));
      setIsCompanyReportBusy(false);
      setIsDailySaving(false);
      setShowCompanyPublishConfirm(false);
      void loadDailyReports(selectedDate);
      return;
    }
    const { data: closedRows, error: closeError } = publishCloseResult;

    if (closeError) {
      logSupabaseError('Forum daily forum publish bulk-close failed', closeError);
      setDailyError('לא ניתן לסגור את כל דוחות היום כרגע. בדוק הרשאות או נסה שוב.');
      setIsCompanyReportBusy(false);
      setIsDailySaving(false);
      setShowCompanyPublishConfirm(false);
      await loadDailyReports(selectedDate);
      return;
    }

    const closed = (closedRows ?? []) as DailyReportRow[];

    // Checking only "did anything close" is not enough: if the caller's role
    // and the database's is_commander ever disagree, the bulk update is
    // silently narrowed by RLS to the "owner update own" policy, so it
    // closes only their own report — `closed.length` is a real, positive
    // number, and an `=== 0` check would see a success. Comparing against how
    // many were actually open beforehand is what tells full from partial
    // apart; the two are otherwise indistinguishable from the response alone.
    const openBefore = dailyReports.filter(report => report.status !== 'closed').length;
    if (openBefore > 0 && closed.length === 0) {
      setDailyError('לא נסגר אף דוח. ייתכן שאין לך הרשאה לסגור את דוחות היום, או שהם כבר נסגרו במקביל.');
      setIsCompanyReportBusy(false);
      setIsDailySaving(false);
      setShowCompanyPublishConfirm(false);
      await loadDailyReports(selectedDate);
      return;
    }
    if (closed.length < openBefore) {
      // Some reports closed (this account's own, most likely) but not all —
      // the forum is NOT distributed. Never say otherwise, and never carry
      // forward or audit-log this as a completed publish.
      setDailyError(
        `נסגרו רק ${closed.length} מתוך ${openBefore} דוחות פתוחים — הפורום עדיין לא הופץ במלואו. ` +
        `ייתכן שאין לך הרשאת מפקד לסגור דוחות שאינם בבעלותך. פנה למ״פ/סמ״פ לסגירה מלאה.`,
      );
      setIsCompanyReportBusy(false);
      setIsDailySaving(false);
      setShowCompanyPublishConfirm(false);
      await loadDailyReports(selectedDate);
      return;
    }

    // 3) Carry each closed report forward — fire-and-forget, never blocks the publish.
    closed.forEach(row => {
      void carryForwardClosedReport(row).catch(carryError => {
        logSupabaseError('Forum publish carry-forward threw', carryError);
      });
    });

    void createAuditLog(supabase, {
      userId: dbProfile.id,
      userName: dbProfile.name,
      userRole: dbProfile.role,
      actionType: 'forum_daily_forum_published',
      entityType: 'forum_daily_report',
      entityId: savedCompany.id,
      previousValue: { report_date: selectedDate },
      newValue: { report_date: selectedDate, closed_count: closed.length },
    });

    setShowCompanyPublishConfirm(false);
    setDailySuccess(`הפורום הופץ ונסגר. נסגרו ${closed.length} דוחות.`);
    setIsCompanyReportBusy(false);
    setIsDailySaving(false);
    await loadDailyReports(selectedDate);
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="פורום מוביל" subtitle="מרכז הודעות ועדכונים פלוגתי" category="פלוגה א׳" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[0.9fr_1.4fr]">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      </div>
    );
  }

  const renderPostsTab = () => (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[0.85fr_1.35fr]">
      <form onSubmit={handleCreatePost} className="tactical-glass-card rounded-3xl p-5 shadow-[0_16px_44px_rgba(2,1,8,0.08)]">
        <div className="mb-5 flex items-start gap-3">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--brand)]/10 text-[var(--brand)]">
            <Send className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">פרסום פוסט חדש</h2>
            <p className="mt-1 text-sm font-bold leading-relaxed text-[var(--text-muted-accessible)]">עדכון קצר וברור למפקדים ולבעלי התפקידים.</p>
          </div>
        </div>

        {formError && <div className="mb-4 rounded-2xl border border-[var(--color-danger)]/25 bg-[var(--color-danger)]/10 px-4 py-3 text-sm font-bold text-[var(--color-danger)]">{formError}</div>}

        <div className="space-y-4">
          <label className="block">
            <span className="mb-2 block text-sm font-semibold text-[var(--text-primary)]">כותרת *</span>
            <input value={title} onChange={event => setTitle(event.target.value)} className="command-input" placeholder="לדוגמה: עדכון מצב ערב" disabled={isSubmitting} />
          </label>

          <label className="block">
            <span className="mb-2 block text-sm font-semibold text-[var(--text-primary)]">תוכן *</span>
            <AutoGrowTextarea autoList value={body} onChange={event => setBody(event.target.value)} className="command-input" placeholder="כתוב את העדכון המרכזי, החלטות, פערים או דגשים להמשך." disabled={isSubmitting} />
          </label>

          {canSeeAll && (
            <label className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] px-4 py-3">
              <span>
                <span className="block text-sm font-semibold text-[var(--text-primary)]">נעץ בראש הפורום</span>
                <span className="text-xs font-bold text-[var(--text-muted-accessible)]">זמין למפקדים בלבד</span>
              </span>
              <input type="checkbox" checked={isPinned} onChange={event => setIsPinned(event.target.checked)} className="h-5 w-5 accent-[var(--action)]" disabled={isSubmitting} />
            </label>
          )}

          <GlossyButton type="submit" variant="orange" size="lg" disabled={isSubmitting} className="w-full">
            <Send className="h-4 w-4" />
            {isSubmitting ? 'מפרסם...' : 'פרסם לפורום'}
          </GlossyButton>
        </div>
      </form>

      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">עדכונים אחרונים</h2>
          <p className="text-sm font-bold text-[var(--text-muted-accessible)]">{posts.length} פוסטים זמינים לך</p>
        </div>

        {posts.length === 0 ? (
          <div className="tactical-glass-card rounded-3xl p-8 text-center">
            <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-[var(--brand)]/10 text-[var(--brand)]">
              <MessageSquare className="h-7 w-7" />
            </div>
            <h3 className="text-lg font-semibold text-[var(--text-primary)]">אין עדיין פוסטים בפורום</h3>
            <p className="mx-auto mt-2 max-w-md text-sm font-bold leading-relaxed text-[var(--text-muted-accessible)]">פרסם את העדכון הראשון כדי לפתוח את ערוץ הסנכרון הפלוגתי.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {posts.map(post => (
              <article key={post.id} className="tactical-glass-card rounded-3xl p-5 shadow-[0_14px_36px_rgba(2,1,8,0.07)]">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      {post.is_pinned && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--brand)]/25 bg-[var(--brand)]/10 px-3 py-1 text-xs font-semibold text-[var(--color-action-on-surface)]">
                          <Pin className="h-3.5 w-3.5" />
                          נעוץ
                        </span>
                      )}
                      <span className="text-xs font-bold text-[var(--text-muted-accessible)]">{formatDate(post.created_at)}</span>
                    </div>
                    <h3 className="text-xl font-semibold leading-tight text-[var(--text-primary)]">{post.title}</h3>
                  </div>
                  {canEditPost(post) && editingPostId !== post.id && (
                    <GlossyButton variant="slate" size="sm" onClick={() => startEditPost(post)} disabled={isSubmitting} className="min-w-[96px] shrink-0 whitespace-nowrap px-4">
                      <Pencil className="h-4 w-4" />
                      ערוך
                    </GlossyButton>
                  )}
                </div>
                {editingPostId === post.id ? (
                  <div className="space-y-4 rounded-3xl border border-[var(--brand)]/20 bg-[var(--tactical-glass)] p-4">
                    {editPostError && <div className="rounded-2xl border border-[var(--color-danger)]/25 bg-[var(--color-danger)]/10 px-4 py-3 text-sm font-bold text-[var(--color-danger)]">{editPostError}</div>}
                    <label className="block">
                      <span className="mb-2 block text-sm font-semibold text-[var(--text-primary)]">כותרת *</span>
                      <input value={editPostTitle} onChange={event => setEditPostTitle(event.target.value)} className="command-input" disabled={isSubmitting} />
                    </label>
                    <label className="block">
                      <span className="mb-2 block text-sm font-semibold text-[var(--text-primary)]">תוכן *</span>
                      <AutoGrowTextarea autoList value={editPostBody} onChange={event => setEditPostBody(event.target.value)} className="command-input" disabled={isSubmitting} />
                    </label>
                    {canSeeAll && (
                      <label className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] px-4 py-3">
                        <span className="text-sm font-semibold text-[var(--text-primary)]">נעוץ בראש הפורום</span>
                        <input type="checkbox" checked={editPostPinned} onChange={event => setEditPostPinned(event.target.checked)} className="h-5 w-5 accent-[var(--action)]" disabled={isSubmitting} />
                      </label>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <GlossyButton variant="orange" size="sm" onClick={() => void saveEditedPost(post)} disabled={isSubmitting}>
                        <Save className="h-4 w-4" />
                        {isSubmitting ? 'שומר...' : 'שמור'}
                      </GlossyButton>
                      <GlossyButton variant="slate" size="sm" onClick={cancelEditPost} disabled={isSubmitting}>
                        ביטול
                      </GlossyButton>
                    </div>
                  </div>
                ) : (
                  <p className="whitespace-pre-wrap text-sm font-semibold leading-7 text-[var(--text-secondary)]">{post.body}</p>
                )}
                <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-4 text-xs font-semibold text-[var(--text-muted-accessible)]">
                  <span>מאת: <strong className="text-[var(--text-primary)]">{post.authorName ?? 'משתמש'}</strong></span>
                  <span>·</span>
                  <span>יחידה: <strong className="text-[var(--text-primary)]">{post.unitName ?? 'לא שויך'}</strong></span>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );

  // Top-of-form card for the company structured report: explains the auto-aggregation and
  // exposes build/refresh, the "rolled up at" stamp, manual-edit hint, and aggregation warnings.
  const renderCompanyAggregationHeader = () => (
    <div className="tactical-glass-card rounded-3xl p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--brand)]/10 text-[var(--brand)]">
            <FileText className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-lg font-semibold text-[var(--text-primary)]">ריכוז פלוגתי מהמ״מים</h3>
            <p className="mt-1 text-sm font-bold leading-relaxed text-[var(--text-muted-accessible)]">
              דוח פלוגתי מובנה באותו פורמט כמו דוח מ״מ. השדות מתמלאים אוטומטית מסיכומי המ״מים — בדוק, ערוך לפי הצורך ושמור. "דגשי מ״פ" נכתבים ידנית.
            </p>
          </div>
        </div>
        {companyGeneratedAt && (
          <span className="w-fit shrink-0 rounded-full border border-[var(--border-subtle)] bg-[var(--tactical-glass)] px-3 py-1.5 text-xs font-semibold text-[var(--text-muted-accessible)]">
            רוכז לאחרונה: {formatDate(companyGeneratedAt)}
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <GlossyButton variant="orange" size="sm" onClick={handleBuildCompanyReport} disabled={isCompanyReportBusy || isDailySaving || isCompanyReportLocked}>
          <RefreshCw className="h-4 w-4" />
          {companyGeneratedAt ? 'בנה מחדש מהדיווחים' : 'בנה מהדיווחים'}
        </GlossyButton>
        <GlossyButton variant="slate" size="sm" onClick={handleBuildCompanyReport} disabled={isCompanyReportBusy || isDailySaving || isCompanyReportLocked}>
          רענן מהדוחות
        </GlossyButton>
      </div>

      {reportDraft.company_report_manually_edited && !isCompanyReportLocked && (
        <p className="mt-3 text-xs font-semibold text-[var(--color-action-on-surface)]">הדוח נערך ידנית — רענון מהדוחות יבקש אישור לפני החלפה.</p>
      )}

      {companyReportWarnings.length > 0 && (
        <div className="mt-3 rounded-2xl border border-[var(--color-warning)]/25 bg-[var(--color-warning)]/10 px-4 py-3 text-sm font-bold text-[var(--color-warning)]">
          <div className="mb-1 flex items-center gap-2 font-semibold">
            <AlertCircle className="h-4 w-4 shrink-0" />
            שים לב — פערים בדיווחים
          </div>
          <ul className="list-disc space-y-1 pr-5">
            {companyReportWarnings.map(warning => <li key={warning}>{warning}</li>)}
          </ul>
        </div>
      )}

      {isCompanyReportLocked && (
        <div className="mt-3 flex items-center gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] px-4 py-3 text-sm font-semibold text-[var(--text-primary)]">
          <Lock className="h-4 w-4 shrink-0 text-[var(--brand)]" />
          הפורום נסגר. לעריכה נוספת יש לפתוח את נעילת הדוח הפלוגתי.
        </div>
      )}
    </div>
  );

  // Manual schedule/narrative block for the company report — kept for the WhatsApp output and
  // never touched by the aggregation. Collapsed by default so the structured roll-up leads.
  const renderCompanyScheduleSection = () => (
    <details className="tactical-glass-card group rounded-3xl p-5">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
        <span className="text-lg font-semibold text-[var(--text-primary)]">לו״ז ודגשים להפצה <span className="text-sm font-bold text-[var(--text-muted-accessible)]">(ידני)</span></span>
        <span className="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-[var(--text-muted-accessible)]">
          <span className="group-open:hidden">פתח ▾</span>
          <span className="hidden group-open:inline">סגור ▴</span>
        </span>
      </summary>
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        {([
          ['commander_opening', 'פתיחת מ״פ'],
          ['company_summary', 'סיכום פלוגתי'],
          ['tomorrow_schedule', 'לו״ז פלוגתי למחר'],
          ['parallel_schedule', 'לו״ז מקביל'],
        ] as Array<[ReportDraftTextField, string]>).map(([field, label]) => (
          <label key={field} className="block">
            <span className="mb-2 block text-sm font-semibold text-[var(--text-primary)]">{label}</span>
            <AutoGrowTextarea autoList value={reportDraft[field]} onChange={event => handleStructuredFieldChange(field, event.target.value)} className="command-input" disabled={isDailySaving || isSelectedReportReadOnly} />
          </label>
        ))}
      </div>
    </details>
  );

  const renderCompanyPublishBlock = () => (
    <div className="tactical-glass-card rounded-3xl border border-[var(--brand)]/20 bg-[var(--brand)]/5 p-5">
      <div className="mb-1 text-sm font-semibold text-[var(--text-primary)]">הפצה וסגירת פורום</div>
      <p className="mb-3 text-xs font-bold leading-relaxed text-[var(--text-muted-accessible)]">
        שמירת הדוח הפלוגתי הסופי וסגירת כל דוחות היום לכלל הפלוגה. הדוחות ננעלים לקריאה בלבד; ניתן עדיין לפתוח דוח בודד מחדש לפי הצורך.
      </p>
      <GlossyButton variant="orange" onClick={() => setShowCompanyPublishConfirm(true)} disabled={isCompanyReportBusy || isDailySaving || isCompanyReportLocked}>
        <Send className="h-4 w-4" />
        הפץ וסגור פורום
      </GlossyButton>
    </div>
  );

  const renderSelectedReportForm = () => {
    if (!selectedNode) {
      return (
        <div className="tactical-glass-card rounded-3xl border border-[var(--color-warning)]/25 bg-[var(--color-warning)]/10 p-5">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-warning)]" />
            <div>
              <h3 className="text-lg font-semibold text-[var(--text-primary)]">הדוח של הטיוטה אינו זמין</h3>
              <p className="mt-1 text-sm font-bold leading-relaxed text-[var(--color-warning)]">{unavailableDailyDraftMessage}</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <GlossyButton variant="slate" onClick={() => void loadDailyReports(selectedDate)} disabled={isDailyLoading || isDailySaving}>
              <RefreshCw className="h-4 w-4" />
              בדוק אם הדוח חזר
            </GlossyButton>
            <GlossyButton variant="slate" onClick={discardUnavailableDailyDraft} disabled={isDailySaving || dailyNodes.length === 0}>
              <Trash2 className="h-4 w-4" />
              מחק טיוטה ובחר דוח אחר
            </GlossyButton>
          </div>
        </div>
      );
    }

    if (selectedNode.level === 'whatsapp') {
      return (
        <div className="tactical-glass-card rounded-3xl p-5">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <Clipboard className="h-5 w-5 text-[var(--brand)]" />
              <h3 className="text-lg font-semibold text-[var(--text-primary)]">תוצר WhatsApp / סיכום יומי</h3>
            </div>
            <div className="flex flex-wrap gap-2">
              <GlossyButton variant={whatsappMode === 'short' ? 'orange' : 'slate'} size="sm" onClick={() => setWhatsappMode('short')}>
                הודעה קצרה
              </GlossyButton>
              <GlossyButton variant={whatsappMode === 'detailed' ? 'orange' : 'slate'} size="sm" onClick={() => setWhatsappMode('detailed')}>
                הודעה מפורטת
              </GlossyButton>
              <GlossyButton variant="orange" size="sm" onClick={() => void copyWhatsappText()}>
                <Clipboard className="h-4 w-4" />
                העתק פלט WhatsApp
              </GlossyButton>
              {pdfButtons('slate')}
            </div>
          </div>
          <textarea readOnly aria-label="תצוגת פלט WhatsApp" value={generateWhatsappText()} className="command-input min-h-80 resize-none" dir="rtl" />
        </div>
      );
    }

    if (!selectedReport && !canUseDraftFormForSelectedNode) {
      return (
        <div className="tactical-glass-card rounded-3xl p-8 text-center">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-[var(--brand)]/10 text-[var(--brand)]">
            <FileText className="h-7 w-7" />
          </div>
          <h2 className="text-xl font-semibold text-[var(--text-primary)]">נדרש שיוך משתמש</h2>
          <p className="mx-auto mt-2 max-w-xl text-sm font-bold leading-relaxed text-[var(--text-muted-accessible)]">
            לא ניתן לפתוח דוח למחלקה בלי מ״מ/משתמש משויך. ניתן ליצור דוח ידנית עבור משתמש דרך "צור דוח עבור משתמש".
          </p>
          {canSeeAll && (
            <div className="mx-auto mt-5 grid grid-cols-1 max-w-2xl gap-3 rounded-3xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] p-4 text-right lg:grid-cols-3">
              <label className="block">
                <span className="mb-2 block text-sm font-semibold text-[var(--text-primary)]">צור דוח עבור משתמש</span>
                <select value={selectedOwnerId} onChange={event => handleDailyOwnerChange(event.target.value)} className="command-select">
                  <option value="">עבורי</option>
                  {ownerOptions.map(owner => (
                    <option key={owner.id} value={owner.id}>
                      {owner.name || owner.email} · {owner.role}{owner.units?.name ? ` · ${owner.units.name}` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-semibold text-[var(--text-primary)]">סוג דיווח</span>
                <select value={commanderReportLevel} onChange={event => setCommanderReportLevel(event.target.value as ReportLevel)} className="command-select">
                  {showSquadReportsInLeadingForum && <option value="squad">squad · מ״כ/כיתה</option>}
                  <option value="platoon">platoon · מ״מ/מחלקה</option>
                  <option value="company">company · פלוגה</option>
                  <option value="staff">staff · מפל״ג</option>
                </select>
              </label>
              {commanderReportLevel === 'staff' && (
                <label className="block">
                  <span className="mb-2 block text-sm font-semibold text-[var(--text-primary)]">תפקיד מפל״ג</span>
                  <select value={commanderStaffRole} onChange={event => setCommanderStaffRole(event.target.value as StaffRole)} className="command-select">
                    {staffNodes.map(staff => <option key={staff.id} value={staff.id}>{staff.label}</option>)}
                  </select>
                </label>
              )}
            </div>
          )}
          {canSeeAll && selectedOwnerId && (
            <GlossyButton variant="orange" size="lg" onClick={() => void createOrOpenOwnReport(selectedNode)} disabled={isDailySaving} className="mt-5">
              צור דוח עבור המשתמש שנבחר
            </GlossyButton>
          )}
        </div>
      );
    }

    const displayedStatus = selectedReport?.status ?? 'draft';
    const isReadView = Boolean(selectedReport) && !isEditingReport;
    const readContent = sanitizeReportContent(emptyReportDraft(), selectedReport?.content ?? {});
    const hasSecondaryContent = squadSecondaryFields.some(field => readContent[field.key].trim().length > 0);
    const returnedInfo = selectedReport && selectedReport.status === 'in_progress' && selectedReport.metadata?.returned_note
      ? {
          note: String(selectedReport.metadata.returned_note),
          byName: typeof selectedReport.metadata.returned_by_name === 'string' ? selectedReport.metadata.returned_by_name : null,
          at: typeof selectedReport.metadata.returned_at === 'string' ? selectedReport.metadata.returned_at : null,
        }
      : null;

    // The previous report of this slot, when it is not today's own report.
    const changesBaseContent = isReadView && changesBase?.scope === selectedDailyDraftScope && changesBase.report.id !== selectedReport?.id
      ? sanitizeReportContent(emptyReportDraft(), changesBase.report.content ?? {})
      : null;
    const isMarkingChanges = Boolean(changesBaseContent) && showChanges;

    // Only fills the form on the tasks page; the user creates the task there.
    const openTaskFromDecision = (line: string, label: string) => {
      const ownerId = selectedReport?.report_level === 'company' ? null : selectedReport?.owner_user_id ?? null;
      setTaskDraft(taskDraftFromDecision({
        line,
        source: `${selectedNode.label} · ${label}`,
        date: formatSelectedDate(selectedDate),
        // Not to oneself: a task from me to me is personal and hidden from the unit.
        assigneeId: ownerId === dbProfile?.id ? null : ownerId,
      }));
      router.push('/tasks');
    };

    const renderDecisionToTask = (field: ReportDraftTextField, label: string, text: string) => {
      const lines = decisionLines(text);
      if (lines.length === 0) return null;
      const key = `${selectedReport?.id}:${field}`;
      const isOpen = lines.length > 1 && openDecisions === key;
      return (
        <div className="mt-3 border-t border-[var(--border-subtle)] pt-2">
          <button
            type="button"
            onClick={() => (lines.length === 1 ? openTaskFromDecision(lines[0], label) : setOpenDecisions(isOpen ? null : key))}
            aria-expanded={lines.length > 1 ? isOpen : undefined}
            className="touch-target inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-sm font-bold text-[var(--color-action-on-surface)] transition hover:bg-[var(--surface-muted)]"
          >
            <Plus className="h-4 w-4" />
            {isOpen ? 'בחר החלטה' : 'צור משימה'}
          </button>
          {isOpen && (
            <ul className="mt-1 space-y-1">
              {lines.map((line, index) => (
                <li key={index}>
                  <button
                    type="button"
                    onClick={() => openTaskFromDecision(line, label)}
                    className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-3 py-2 text-right text-sm font-semibold text-[var(--text-primary)] transition hover:border-[var(--action)]/24"
                  >
                    <span className="min-w-0 flex-1">{line}</span>
                    <ChevronLeft className="h-4 w-4 shrink-0 text-[var(--brand)]" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      );
    };

    const renderReadSection = (Icon: LucideIcon, label: string, value: string, wide = false, field?: ReportDraftTextField) => {
      const text = value.trim();
      const segments = isMarkingChanges && changesBaseContent && field && text
        ? diffAddedWords(String(changesBaseContent[field] ?? ''), text)
        : null;
      const isNew = Boolean(segments && hasAddedText(segments));
      return (
        <div key={label} className={`rounded-2xl border bg-[var(--tactical-glass)] p-4 ${isNew ? 'border-[var(--color-success)]/35' : 'border-[var(--border-subtle)]'} ${wide ? 'sm:col-span-2' : ''}`}>
          <div className="mb-2 flex items-center gap-2">
            <Icon className="h-4 w-4 shrink-0 text-[var(--brand)]" />
            <span className="text-sm font-semibold text-[var(--text-primary)]">{label}</span>
            {isNew && (
              <span className="mr-auto rounded-full bg-[var(--color-success)]/12 px-2 py-0.5 text-caption font-bold text-[var(--color-success)]">עודכן</span>
            )}
          </div>
          <p className={`whitespace-pre-wrap text-sm leading-6 ${text ? 'font-semibold text-[var(--text-secondary)]' : 'font-bold text-[var(--command-subtle)]'}`}>
            {segments
              ? segments.map((segment, index) => (segment.added
                ? <mark key={index} className="forum-change rounded-md bg-[var(--color-success)]/15 px-0.5 font-bold text-[var(--color-success)]">{segment.text}</mark>
                : <Fragment key={index}>{segment.text}</Fragment>))
              : text || '—'}
          </p>
          {field && decisionFields.has(field) && renderDecisionToTask(field, label, text)}
        </div>
      );
    };

    const renderReadView = () => {
      if (selectedNode.level === 'staff') {
        return (
          <div className="tactical-glass-card rounded-3xl p-5">
            <h3 className="mb-4 text-lg font-semibold text-[var(--text-primary)]">דיווח מפל״ג מקצועי</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {renderReadSection(User, 'שם', readContent.name, false, 'name')}
              {renderReadSection(FileText, 'התייחסות/דיווח', readContent.notes, true, 'notes')}
            </div>
          </div>
        );
      }

      if (selectedNode.level === 'company') {
        return (
          <div className="space-y-4">
            <div className="tactical-glass-card rounded-3xl p-5">
              <div className="flex items-center gap-4">
                <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[var(--brand)]/10 text-[var(--brand)]">
                  <Users className="h-6 w-6" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[var(--text-muted-accessible)]">מצבת חיילים פלוגתית</p>
                  <p className="command-kpi font-mono text-3xl text-[var(--color-action-on-surface)]" dir="ltr">
                    {String(readContent.present_count ?? '').trim() || '—'}/{String(readContent.total_count ?? '').trim() || '—'}
                  </p>
                </div>
                <span className="mr-auto text-sm font-bold text-[var(--text-muted-accessible)]">נוכחים / סד״כ בבסיס</span>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {squadReadSections.map(section => renderReadSection(section.icon, section.label, readContent[section.key], section.wide, section.key))}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {renderReadSection(Star, 'דגשי מ״פ', readContent.commander_closing, true, 'commander_closing')}
              {companyReadSections
                .filter(section => section.key !== 'commander_closing')
                .map(section => renderReadSection(section.icon, section.label, readContent[section.key], section.key === 'company_summary', section.key))}
            </div>
          </div>
        );
      }

      return (
        <div className="space-y-4">
          <div className="tactical-glass-card rounded-3xl p-5">
            <div className="flex items-center gap-4">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[var(--brand)]/10 text-[var(--brand)]">
                <Users className="h-6 w-6" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[var(--text-muted-accessible)]">מצבת חיילים</p>
                <p className="command-kpi font-mono text-3xl text-[var(--color-action-on-surface)]" dir="ltr">
                  {String(readContent.present_count ?? '').trim() || '—'}/{String(readContent.total_count ?? '').trim() || '—'}
                </p>
              </div>
              <span className="mr-auto text-sm font-bold text-[var(--text-muted-accessible)]">נוכחים / סד״כ בבסיס</span>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {squadReadSections.map(section => renderReadSection(section.icon, section.label, readContent[section.key], section.wide, section.key))}
          </div>
        </div>
      );
    };

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-[var(--text-primary)]">{selectedNode.label}</h2>
            <p className="text-sm font-bold text-[var(--text-muted-accessible)]">{selectedNode.description} · {formatSelectedDate(selectedDate)}</p>
          </div>
          <span className={`rounded-full border px-4 py-2 text-sm font-semibold ${statusTone(displayedStatus)}`}>{statusLabel(displayedStatus)}</span>
        </div>

        {returnedInfo && (
          <div className="flex items-start gap-3 rounded-2xl border border-[var(--color-warning)]/25 bg-[var(--color-warning)]/10 px-4 py-3">
            <Undo2 className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-warning)]" />
            <div className="text-sm font-bold text-[var(--color-warning)]">
              <span className="block font-semibold">הדוח הוחזר לדרג מטה</span>
              <span>
                {returnedInfo.note}
                {returnedInfo.byName ? ` · ע״י ${returnedInfo.byName}` : ''}
                {returnedInfo.at ? ` · ${formatDate(returnedInfo.at)}` : ''}
              </span>
            </div>
          </div>
        )}

        {pendingCarryOver && (!isReadView || isSelectedSlotCarryOverTarget) && (
          <div className="flex flex-col gap-3 rounded-2xl border border-[var(--brand)]/25 bg-[var(--brand)]/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <CalendarClock className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-action-on-surface)]" />
              {appliedCarryOver && !isReadView ? (
                <div className="text-sm font-bold text-[var(--text-primary)]">
                  <span className="block font-semibold">מולא מהדוח של {formatSelectedDate(pendingCarryOver.report_date)}</span>
                  <span className="text-[var(--text-muted-accessible)]">ערוך את מה שהשתנה ולחץ ״הגש לדרג הבא״. עד אז שום דבר לא נשמר ולא הוגש.</span>
                </div>
              ) : (
                <div className="text-sm font-bold text-[var(--text-primary)]">
                  <span className="block font-semibold">יש דוח קודם מ{formatSelectedDate(pendingCarryOver.report_date)}</span>
                  <span className="text-[var(--text-muted-accessible)]">
                    {isSelectedSlotCarryOverTarget
                      ? 'אפשר להעתיק אותו לכאן ולערוך רק את מה שהשתנה.'
                      : 'אפשר להעתיק אותו שוב לכאן במקום מה שכתוב. שום דבר לא נשמר עד שתלחץ שמור.'}
                  </span>
                </div>
              )}
            </div>
            {appliedCarryOver && !isReadView ? (
              <GlossyButton variant="slate" size="sm" onClick={dismissCarryOver} disabled={isDailySaving} className="shrink-0">
                <RefreshCw className="h-4 w-4" />
                התחל דוח ריק
              </GlossyButton>
            ) : (
              <GlossyButton variant="orange" size="sm" onClick={applyCarryOverNow} disabled={isDailySaving} className="shrink-0">
                <Clipboard className="h-4 w-4" />
                העתק מהדוח הקודם
              </GlossyButton>
            )}
          </div>
        )}

        {isReadView && changesBaseContent && changesBase && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--color-success)]/25 bg-[var(--color-success)]/8 px-4 py-2.5">
            <span className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
              <Highlighter className="h-4 w-4 shrink-0 text-[var(--color-success)]" />
              {showChanges
                ? <>מסומן <mark className="forum-change rounded-md bg-[var(--color-success)]/15 px-1 text-[var(--color-success)]">בירוק</mark>: מה שנוסף או השתנה מאז הדוח של {formatSelectedDate(changesBase.report.report_date)}</>
                : <>אפשר לסמן מה השתנה מאז הדוח של {formatSelectedDate(changesBase.report.report_date)}</>}
            </span>
            <button
              type="button"
              onClick={() => setShowChanges(current => !current)}
              className="touch-target rounded-xl px-3 py-1.5 text-xs font-bold text-[var(--color-action-on-surface)] transition hover:bg-[var(--surface-muted)]"
            >
              {showChanges ? 'הסתר סימון' : 'סמן שינויים'}
            </button>
          </div>
        )}

        {isReadView ? renderReadView() : selectedNode.level === 'staff' ? (
          <div className="tactical-glass-card rounded-3xl p-5">
            <h3 className="mb-4 text-lg font-semibold text-[var(--text-primary)]">דיווח מפל״ג מקצועי</h3>
            <label className="mb-4 block">
              <span className="mb-2 block text-sm font-semibold text-[var(--text-primary)]">שם</span>
              <input value={reportDraft.name} onChange={event => updateDraft('name', event.target.value)} className="command-input" disabled={isDailySaving || isSelectedReportReadOnly} />
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-semibold text-[var(--text-primary)]">התייחסות/דיווח</span>
              <AutoGrowTextarea autoList value={reportDraft.notes} onChange={event => updateDraft('notes', event.target.value)} className="command-input" disabled={isDailySaving || isSelectedReportReadOnly} />
            </label>
          </div>
        ) : (
          <div className="space-y-4">
            {selectedNode.level === 'company' && renderCompanyAggregationHeader()}

            <div className="tactical-glass-card rounded-3xl p-5">
              <div className="flex items-center gap-4">
                <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[var(--brand)]/10 text-[var(--brand)]">
                  <Users className="h-6 w-6" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[var(--text-primary)]">{selectedNode.level === 'company' ? 'מצבת חיילים פלוגתית' : 'מצבת חיילים'}</p>
                  <p className="command-kpi font-mono text-3xl text-[var(--color-action-on-surface)]" dir="ltr">
                    {String(reportDraft.present_count ?? '').trim() || '—'}/{String(reportDraft.total_count ?? '').trim() || '—'}
                  </p>
                </div>
                <span className="mr-auto hidden text-sm font-bold text-[var(--text-muted-accessible)] sm:block">
                  {selectedNode.level === 'company' ? 'נוכחים / סד״כ — סכום מהמחלקות' : 'נוכחים / סד״כ בבסיס'}
                </span>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 border-t border-[var(--border-subtle)] pt-4">
                {squadManpowerFields.map(field => (
                  <label key={field.key} className="block">
                    <span className="mb-1 block text-xs font-semibold text-[var(--text-muted-accessible)]">{field.label}</span>
                    <input
                      value={reportDraft[field.key]}
                      onChange={event => handleStructuredFieldChange(field.key, event.target.value)}
                      inputMode="numeric"
                      placeholder="0"
                      className="command-input w-full text-center font-mono text-lg font-semibold text-[var(--text-primary)]"
                      disabled={isDailySaving || isSelectedReportReadOnly}
                    />
                  </label>
                ))}
              </div>
            </div>

            <div className="tactical-glass-card rounded-3xl p-5">
              <h3 className="mb-4 text-lg font-semibold text-[var(--text-primary)]">{selectedNode.level === 'company' ? 'ריכוז פלוגתי מהמ״מים' : selectedNode.level === 'platoon' ? 'סיכום מ״מ / מחלקה' : 'דיווח מ״כ / כיתה'}</h3>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {squadPrimaryFields.map(field => (
                  <label key={field.key} className="block">
                    <span className="mb-2 block text-sm font-semibold text-[var(--text-primary)]">{field.label}</span>
                    <AutoGrowTextarea autoList value={reportDraft[field.key]} onChange={event => handleStructuredFieldChange(field.key, event.target.value)} className="command-input" disabled={isDailySaving || isSelectedReportReadOnly} />
                    {field.sensitive && <FieldPrivacyHint />}
                  </label>
                ))}
              </div>
            </div>

            <details className="tactical-glass-card group rounded-3xl p-5" open={hasSecondaryContent || selectedNode.level === 'company'}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
                <span className="text-lg font-semibold text-[var(--text-primary)]">הרחבות וסיכום</span>
                <span className="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-[var(--text-muted-accessible)]">
                  <span className="group-open:hidden">פרטים נוספים ▾</span>
                  <span className="hidden group-open:inline">הסתר פרטים ▴</span>
                </span>
              </summary>
              <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
                {squadSecondaryFields.map(field => (
                  <label key={field.key} className={field.wide ? 'block lg:col-span-2' : 'block'}>
                    <span className="mb-2 block text-sm font-semibold text-[var(--text-primary)]">{field.label}</span>
                    <AutoGrowTextarea autoList value={reportDraft[field.key]} onChange={event => handleStructuredFieldChange(field.key, event.target.value)} className="command-input" disabled={isDailySaving || isSelectedReportReadOnly} />
                  </label>
                ))}
                {selectedNode.level === 'company' && (
                  <label className="block lg:col-span-2">
                    <span className="mb-2 block text-sm font-semibold text-[var(--text-primary)]">דגשי מ״פ <span className="text-xs font-bold text-[var(--text-muted-accessible)]">(ידני — לא נגזר אוטומטית)</span></span>
                    <AutoGrowTextarea autoList value={reportDraft.commander_closing} onChange={event => handleStructuredFieldChange('commander_closing', event.target.value)} className="command-input" disabled={isDailySaving || isSelectedReportReadOnly} />
                  </label>
                )}
              </div>
            </details>

            {selectedNode.level === 'company' && renderCompanyScheduleSection()}
          </div>
        )}

        {canPublishForum && selectedNode.level === 'company' && renderCompanyPublishBlock()}

        {/* The report's actions (מ״פ, 24.11.2026: fewer buttons). One button
            per thing to do, shown only when it applies — no disabled
            look-alikes — and nothing that wipes a report sits next to "הגש".
            The reset-report button is gone; deleting stays apart, under פעולות מתקדמות. */}
        {/* The message of the last action, right by the buttons: on a phone
            the banner at the top of the page is a long scroll away. */}
        {(dailyError || dailySuccess) && (
          <div
            ref={reportActionFeedbackRef}
            role={dailyError ? 'alert' : 'status'}
            className={dailyError
              ? 'flex items-start gap-3 rounded-2xl border border-[var(--color-danger)]/25 bg-[var(--color-danger)]/10 px-4 py-3 text-sm font-bold text-[var(--color-danger)]'
              : 'rounded-2xl border border-[var(--color-success)]/25 bg-[var(--color-success)]/10 px-4 py-3 text-sm font-bold text-[var(--color-success)]'}
          >
            {dailyError && <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />}
            <span>{dailyError ?? dailySuccess}</span>
          </div>
        )}
        {!dailyError && !dailySuccess && awaitsSubmit && (selectedReport?.status === 'draft' || selectedReport?.status === 'in_progress') && (
          <div className="flex items-start gap-3 rounded-2xl border border-[var(--color-warning)]/25 bg-[var(--color-warning)]/10 px-4 py-3 text-sm font-bold text-[var(--color-warning)]">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <span>הדוח הזה עוד לא הוגש.</span>
          </div>
        )}
        <div className="tactical-glass-card flex flex-wrap items-center gap-2 rounded-3xl p-4">
            {selectedReport?.status === 'closed' && (
              <span className="inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--tactical-glass)] px-4 py-2 text-sm font-semibold text-[var(--text-primary)]">
                <Lock className="h-4 w-4 text-[var(--brand)]" />
                {canReopenSelectedReport ? 'נסגר' : 'הדוח נעול'}
              </span>
            )}
            {canReopenSelectedReport && (
              <GlossyButton variant="slate" onClick={() => void reopenSelectedReport()} disabled={isDailySaving}>
                פתח נעילה
              </GlossyButton>
            )}
            {(selectedReport ? selectedReport.status !== 'closed' && selectedReport.status !== 'submitted' : canUseDraftFormForSelectedNode) && (
              <GlossyButton variant={awaitsSubmit ? 'orange' : 'slate'} onClick={() => void submitSelectedReport()} disabled={isDailySaving}>
                <CheckCircle2 className="h-4 w-4" />
                הגש לדרג הבא
              </GlossyButton>
            )}
            {isReadView ? (
              <GlossyButton variant="slate" onClick={() => setIsEditingReport(true)} disabled={isDailySaving || isSelectedReportReadOnly || selectedReport?.status === 'closed'}>
                <Pencil className="h-4 w-4" />
                ערוך דוח
              </GlossyButton>
            ) : (
              <>
                <GlossyButton variant={awaitsSubmit && selectedReport?.status !== 'submitted' ? 'slate' : 'orange'} onClick={() => void saveSelectedReport()} disabled={isDailySaving || isSelectedReportReadOnly || selectedReport?.status === 'closed'}>
                  <Save className="h-4 w-4" />
                  {isDailySaving ? 'שומר...' : awaitsSubmit && selectedReport?.status !== 'submitted' ? 'שמור טיוטה' : 'שמור'}
                </GlossyButton>
                {selectedReport && (
                  <GlossyButton
                    variant="slate"
                    onClick={() => {
                      replaceWithCleanDailyDraft(draftFromReport(selectedReport));
                      setIsEditingReport(false);
                    }}
                    disabled={isDailySaving}
                  >
                    ביטול עריכה
                  </GlossyButton>
                )}
              </>
            )}
            {/* "סגור" and "אשר ושחרר" were two buttons doing the same close. */}
            {selectedReport && canSeeAll && selectedReport.status !== 'closed' && (
              <GlossyButton variant="slate" onClick={() => void closeSelectedReport()} disabled={isDailySaving}>
                {selectedReport.status === 'submitted' ? 'אשר ושחרר' : 'סגור'}
              </GlossyButton>
            )}
            {selectedReport && canSeeAll && selectedReport.status === 'submitted' && (
              <GlossyButton variant="slate" onClick={() => void returnSelectedReport()} disabled={isDailySaving}>
                החזר לדרג מטה
              </GlossyButton>
            )}
        </div>
        {canDeleteSelectedReport && (
          <div className="rounded-3xl border border-[var(--color-danger)]/25 bg-[var(--color-danger)]/10 p-3">
            <div className="mb-2 text-xs font-semibold text-[var(--color-danger)]">פעולות מתקדמות</div>
            <button
              type="button"
              onClick={() => void deleteSelectedReport()}
              disabled={isDailySaving}
              className="touch-target flex min-h-9 items-center justify-center gap-2 rounded-xl border border-[var(--color-danger)]/25 bg-[var(--tactical-glass)] px-3 text-xs font-semibold text-[var(--color-danger)] transition hover:border-[var(--color-danger)]/25 hover:bg-[var(--color-danger)]/10 disabled:pointer-events-none disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              מחק דוח
            </button>
          </div>
        )}
      </div>
    );
  };

  // Up to the xl width the list of reports sits above the report, so reading
  // them one after the other meant scrolling back up after each one.
  const renderNextReportNav = () => (previousReportNode || nextReportNode) && (
    <nav aria-label="מעבר בין דוחות" className="grid grid-cols-2 gap-2 xl:hidden">
      {([
        [previousReportNode, 'הדוח הקודם', ChevronRight],
        [nextReportNode, 'הדוח הבא', ChevronLeft],
      ] as const).map(([node, label, Icon]) => (node ? (
        <button
          key={label}
          type="button"
          data-node-id={node.id}
          data-from-report-end="true"
          onClick={handleSelectDailyNode}
          disabled={isDailySaving}
          className={`flex min-h-14 min-w-0 items-center gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] px-3 py-2 text-right transition hover:border-[var(--action)]/24 disabled:opacity-50 ${label === 'הדוח הבא' ? 'flex-row-reverse' : ''}`}
        >
          <Icon className="h-4 w-4 shrink-0 text-[var(--brand)]" />
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-bold text-[var(--text-muted-accessible)]">{label}</span>
            <span className="block truncate text-sm font-semibold text-[var(--text-primary)]">{node.label}</span>
            <span className="flex items-center gap-1 text-caption font-bold text-[var(--text-muted-accessible)]">
              <span className={`h-2 w-2 shrink-0 rounded-full ${statusDotTone(findReportForNode(node)?.status)}`} />
              {statusLabel(findReportForNode(node)?.status)}
            </span>
          </span>
        </button>
      ) : <span key={label} />))}
    </nav>
  );

  const renderDailyTab = () => (
    <section className="space-y-5">
      <div className="tactical-glass-card rounded-3xl p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <GlossyButton variant="slate" size="sm" onClick={() => transitionDailyDate(shiftDateString(selectedDate, -1))} disabled={isDailySaving}>
              <ChevronRight className="h-4 w-4" />
              יום קודם
            </GlossyButton>
            <GlossyButton variant="slate" size="sm" onClick={() => transitionDailyDate(currentForumDay())} disabled={isDailySaving}>היום</GlossyButton>
            <GlossyButton variant="slate" size="sm" onClick={() => transitionDailyDate(shiftDateString(selectedDate, 1))} disabled={isDailySaving}>
              יום הבא
              <ChevronLeft className="h-4 w-4" />
            </GlossyButton>
          </div>
          <div className="flex items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] px-4 py-3 text-sm font-semibold text-[var(--text-primary)]">
            <CalendarDays className="h-5 w-5 text-[var(--brand)]" />
            <span>{formatSelectedDate(selectedDate)}</span>
            <input
              type="date"
              aria-label="בחירת תאריך הפורום"
              value={dailyDateInputValue}
              onChange={event => {
                const nextDate = event.target.value;
                setDailyDateInputValue(nextDate);
                if (isDateInputValue(nextDate) && !transitionDailyDate(nextDate)) {
                  setDailyDateInputValue(selectedDate);
                }
              }}
              onBlur={() => commitDailyDateInput()}
              onKeyDown={event => {
                if (event.key === 'Enter') commitDailyDateInput(event.currentTarget.value);
              }}
              className="command-input min-h-0 w-auto min-w-36 px-3 py-2 text-sm"
              disabled={isDailySaving}
            />
          </div>
        </div>
      </div>

      <ForumDeadlineBar date={selectedDate} canEdit={hasAdminAccess(dbProfile?.role ?? currentUser?.role)} />

      <div className="flex items-start gap-3 rounded-3xl border border-[var(--brand)]/20 bg-[var(--brand)]/10 px-4 py-3.5">
        <Megaphone className="mt-0.5 h-5 w-5 shrink-0 text-[var(--brand)]" />
        <div className="min-w-0 flex-1">
          <span className="block text-caption font-semibold text-[var(--color-action-on-surface)]">דגשי מ״פ לפורום מוביל · {formatSelectedDate(selectedDate)}</span>
          <p className={`mt-0.5 whitespace-pre-wrap text-sm leading-relaxed ${commanderHighlight ? 'font-semibold text-[var(--text-primary)]' : 'font-bold text-[var(--command-subtle)]'}`}>
            {commanderHighlight || 'טרם מולאו דגשים ליום זה.'}
          </p>
        </div>
      </div>

      {isOfflineDaily && (
        <div className="flex items-center gap-3 rounded-2xl border border-[var(--color-warning)]/25 bg-[var(--color-warning)]/10 px-4 py-3 text-sm font-bold text-[var(--color-warning)]">
          <WifiOff className="h-4 w-4 shrink-0" />
          <span>
            אין רשת — מוצגים דיווחים שנשמרו במכשיר{dailyCachedAt ? ` בשעה ${new Date(dailyCachedAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}` : ''}.
            {pendingSyncCount > 0 && ` יש ${pendingSyncCount} שינויים שממתינים לסנכרון.`}
          </span>
        </div>
      )}
      {!isOfflineDaily && pendingSyncCount > 0 && (
        <div className="flex items-center gap-3 rounded-2xl border border-[var(--brand)]/25 bg-[var(--brand)]/10 px-4 py-3 text-sm font-bold text-[var(--color-action-on-surface)]">
          <RefreshCw className="h-4 w-4 shrink-0 animate-spin" />
          <span>מסנכרן {pendingSyncCount} שינויים שנשמרו בזמן שלא הייתה רשת...</span>
        </div>
      )}

      {dailyError && (
        <div className="flex items-start gap-3 rounded-2xl border border-[var(--color-danger)]/25 bg-[var(--color-danger)]/10 px-4 py-3 text-sm font-bold text-[var(--color-danger)]">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <span>{dailyError}</span>
        </div>
      )}

      {dailySuccess && <div className="rounded-2xl border border-[var(--color-success)]/25 bg-[var(--color-success)]/10 px-4 py-3 text-sm font-bold text-[var(--color-success)]">{dailySuccess}</div>}

      {isDailyLoading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : (
        <div className={`grid grid-cols-1 gap-5 transition-[grid-template-columns] duration-300 ease-out ${isTreeCollapsed ? '' : 'xl:grid-cols-[0.42fr_1fr] xl:items-start'}`}>
          {!isTreeCollapsed && (
          <aside ref={watchRoleList} className="tactical-glass-card rounded-3xl p-4 xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:overflow-auto">
            <div className="mb-4 flex items-center gap-3 rounded-3xl border border-[var(--brand)]/20 bg-[var(--brand)]/10 p-4">
              <div className="min-w-0 flex-1">
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">סדר פורום מוביל</h2>
                <p className="mt-1 text-xs font-bold leading-relaxed text-[var(--text-muted-accessible)]">לחיצה על קבוצה פותחת את הגורמים שלה. כל גורם נשמר עם סטטוס עצמאי.</p>
              </div>
              <button
                type="button"
                onClick={toggleTreeCollapsed}
                aria-expanded={!isTreeCollapsed}
                aria-label="קפל את רשימת בעלי התפקידים"
                className="touch-target inline-flex shrink-0 items-center justify-center rounded-xl border border-[var(--brand)]/25 bg-[var(--tactical-glass)] p-2 text-[var(--color-action-on-surface)] transition hover:bg-[var(--surface)]"
              >
                <PanelRightClose className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2">
              {dailyNodeGroups.map(group => {
                // Commanders start with everything collapsed except the group that holds the
                // current selection; non-commanders keep today's fully expanded list.
                const isExpanded = groupToggles[group.name] ?? (!canSeeAll || group.name === selectedNode?.group);
                const groupDone = group.total > 0 && group.submitted === group.total;
                const groupCountTone = groupDone
                  ? 'border-[var(--color-success)]/25 bg-[var(--color-success)]/10 text-[var(--color-success)]'
                  : group.inProgress > 0
                    ? 'border-[var(--brand)]/25 bg-[var(--brand)]/10 text-[var(--color-action-on-surface)]'
                    : 'border-[var(--border-subtle)] bg-[var(--tactical-glass)] text-[var(--text-muted-accessible)]';
                return (
                  <div key={group.name} className="space-y-2">
                    <button
                      type="button"
                      onClick={() => toggleDailyGroup(group.name, isExpanded)}
                      aria-expanded={isExpanded}
                      className="flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--tactical-glass)] px-3 py-2.5 text-right transition hover:border-[var(--action)]/24 hover:bg-[var(--surface)]"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <ChevronDown className={`h-4 w-4 shrink-0 text-[var(--command-subtle)] transition ${isExpanded ? '' : 'rotate-90'}`} />
                        <span className="truncate text-sm font-semibold text-[var(--text-primary)]">{group.name}</span>
                      </span>
                      {group.total > 0 && (
                        <span className={`shrink-0 rounded-full border px-3 py-1 text-caption font-semibold ${groupCountTone}`}>
                          {`הוגשו ${group.submitted}/${group.total}`}
                          {group.inProgress > 0 ? ` · ${group.inProgress} בטיפול` : ''}
                        </span>
                      )}
                    </button>
                    {isExpanded && (
                      <div className="space-y-2 pr-2">
                        {group.nodes.map(node => {
                          const report = findReportForNode(node);
                          const isActive = selectedNode?.id === node.id;
                          const needsMapping = Boolean(node.requiresOwnerMapping && !report);
                          const wasReturned = Boolean(report?.status === 'in_progress' && report.metadata?.returned_note);
                          return (
                            <button
                              key={node.id}
                              type="button"
                              data-node-id={node.id}
                              onClick={handleSelectDailyNode}
                              className={`w-full rounded-2xl border px-4 py-3 text-right transition ${isActive ? 'border-[var(--brand)]/35 bg-[var(--brand)]/10 shadow-[0_12px_28px_rgba(31,122,46,0.12)]' : 'border-[var(--border-subtle)] bg-[var(--tactical-glass)] hover:bg-[var(--surface)]'}`}
                            >
                              <span className="flex items-start justify-between gap-3">
                                <span className="min-w-0">
                                  <span className="block text-sm font-semibold text-[var(--text-primary)]">{node.label}</span>
                                  <span className="mt-1 block text-xs font-bold leading-relaxed text-[var(--text-muted-accessible)]">
                                    {needsMapping ? 'נדרש שיוך משתמש — עדיין לא משויך בעל תפקיד לגורם הזה' : node.description}
                                  </span>
                                </span>
                                <span className="flex shrink-0 flex-col items-end gap-1">
                                  <span className={`rounded-full border px-3 py-1.5 text-caption font-semibold ${statusTone(needsMapping ? undefined : report?.status)}`}>
                                    <span className={`ml-1 inline-block h-2 w-2 rounded-full ${statusDotTone(needsMapping ? undefined : report?.status)}`} />
                                    {needsMapping ? 'נדרש שיוך' : statusLabel(report?.status)}
                                  </span>
                                  {wasReturned && (
                                    <span className="rounded-full border border-[var(--color-warning)]/25 bg-[var(--color-warning)]/10 px-2 py-0.5 text-caption font-semibold text-[var(--color-warning)]">
                                      הוחזר לדרג מטה
                                    </span>
                                  )}
                                </span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </aside>
          )}

          {typeof document !== 'undefined' && createPortal(
            // Portaled to <body>: the page-transition wrapper (.command-page-transition)
            // sets a CSS transform on every protected page, which makes any descendant's
            // position:fixed relative to THAT element instead of the viewport (a real,
            // silent CSS gotcha — confirmed live, the button rendered ~1000px below the
            // fold). Escaping via a portal is the standard fix, not a workaround.
            // Always rendered (not just while collapsed): the in-aside collapse
            // button only exists at the TOP of the role list, which on mobile
            // (and even on a tall desktop list) scrolls out of reach — a
            // persistent floating toggle stays reachable regardless of scroll
            // position, on any screen size. It steps aside only while the list
            // itself is under it (see watchRoleList).
            <button
              type="button"
              onClick={toggleTreeCollapsed}
              aria-label={isTreeCollapsed ? 'הצג את רשימת בעלי התפקידים' : 'קפל את רשימת בעלי התפקידים'}
              className={`fixed bottom-24 left-4 z-40 flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-2xl border border-[var(--brand)]/25 bg-[var(--surface)] px-3 py-3 sm:px-4 text-sm font-semibold text-[var(--color-action-on-surface)] shadow-[0_14px_32px_rgba(2,1,8,0.16)] transition hover:bg-[var(--action)]/10 md:bottom-6 md:left-6 ${isToggleOverList ? 'invisible' : ''}`}
            >
              {isTreeCollapsed ? <PanelRightOpen className="h-4 w-4" /> : <PanelRightClose className="h-4 w-4" />}
              {/* Icon-only on phones, where the label covered report text. */}
              <span className="hidden sm:inline">{isTreeCollapsed ? 'בעלי תפקידים' : 'כווץ תפריט'}</span>
            </button>,
            document.body,
          )}

          <main ref={reportPanelRef} className="min-w-0 space-y-4 max-md:pb-14">
            {selectedNode && (
              <div className="tactical-glass-card rounded-3xl p-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-xs font-semibold text-[var(--text-muted-accessible)]">הגורם הנבחר</p>
                    <h2 className="text-xl font-semibold text-[var(--text-primary)]">{selectedNode.label}</h2>
                    <p className="text-sm font-bold text-[var(--text-muted-accessible)]">{selectedNode.group} · {selectedNode.description}</p>
                  </div>
                  <span className={`w-fit rounded-full border px-4 py-2 text-sm font-semibold ${statusTone(selectedReport?.status ?? (canUseDraftFormForSelectedNode ? 'draft' : undefined))}`}>
                    {statusLabel(selectedReport?.status ?? (canUseDraftFormForSelectedNode ? 'draft' : undefined))}
                  </span>
                </div>
              </div>
            )}
            {renderSelectedReportForm()}
            {renderNextReportNav()}
            {canSeeAll && selectedNode?.level !== 'whatsapp' && (
              <div className="tactical-glass-card rounded-3xl p-5">
                <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <h3 className="text-lg font-semibold text-[var(--text-primary)]">Preview תוצר WhatsApp</h3>
                  <div className="flex flex-wrap gap-2">
                    <GlossyButton variant={whatsappMode === 'short' ? 'orange' : 'slate'} size="sm" onClick={() => setWhatsappMode('short')}>
                      הודעה קצרה
                    </GlossyButton>
                    <GlossyButton variant={whatsappMode === 'detailed' ? 'orange' : 'slate'} size="sm" onClick={() => setWhatsappMode('detailed')}>
                      הודעה מפורטת
                    </GlossyButton>
                    <GlossyButton variant="slate" size="sm" onClick={() => void copyWhatsappText()}>
                      <Clipboard className="h-4 w-4" />
                      העתק פלט WhatsApp
                    </GlossyButton>
                    {pdfButtons('slate')}
                  </div>
                </div>
                <textarea readOnly aria-label="תצוגת פלט WhatsApp" value={generateWhatsappText()} className="command-input min-h-40 resize-none text-sm" dir="rtl" />
              </div>
            )}
          </main>
        </div>
      )}
    </section>
  );

  return (
    <div className="space-y-6" dir="rtl">
      <PageHeader
        title="פורום מוביל"
        subtitle="מרכז עדכונים, סיכומי מפקדים והודעות תיאום לכלל הפלוגה"
        category="פלוגה א׳"
        actions={(
          <GlossyButton variant="slate" size="sm" onClick={() => void refreshProfile()} disabled={isSubmitting || isDailySaving}>
            <RefreshCw className="h-4 w-4" />
            רענן
          </GlossyButton>
        )}
      />

      {error && (
        <div className="flex items-start gap-3 rounded-2xl border border-[var(--color-danger)]/25 bg-[var(--color-danger)]/10 px-4 py-3 text-sm font-bold text-[var(--color-danger)]">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {renderDailyTab()}

      <CommandConfirmDialog
        open={showCompanyRefreshConfirm}
        onCancel={() => setShowCompanyRefreshConfirm(false)}
        onConfirm={confirmCompanyRefresh}
        title="רענון הדוח הפלוגתי"
        description="ערכת ידנית את הדוח הפלוגתי. רענון מהדוחות יחליף את שדות הריכוז במצב העדכני מהמ״מים (דגשי מ״פ והלו״ז הידני יישמרו). להמשיך?"
        confirmLabel="החלף ורענן"
        loading={isCompanyReportBusy}
      />

      <CommandConfirmDialog
        open={showCompanyPublishConfirm}
        onCancel={() => setShowCompanyPublishConfirm(false)}
        onConfirm={() => void publishAndCloseForum()}
        title="הפצה וסגירת פורום"
        description="פעולה זו תשמור את הנוסח הסופי ותסגור את כל דוחות היום לכלל הפלוגה. הדוחות ינעלו לקריאה בלבד. להמשיך?"
        confirmLabel="הפץ וסגור"
        loading={isCompanyReportBusy}
      />

      <CommandConfirmDialog
        open={!!reportPendingDelete}
        onCancel={() => setReportPendingDelete(null)}
        onConfirm={() => void confirmDeleteSelectedReport()}
        title="מחיקת דוח"
        description="האם למחוק את הדוח? פעולה זו לא ניתנת לשחזור."
        confirmLabel="מחק"
        destructive
        loading={isDailySaving}
      />
    </div>
  );
}
