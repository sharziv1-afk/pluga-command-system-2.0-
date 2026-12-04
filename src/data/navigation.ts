import {
  CalendarClock,
  CheckSquare,
  GraduationCap,
  LayoutDashboard,
  Lightbulb,
  type LucideIcon,
  MessageSquare,
  Shield,
  Table2,
  User,
} from 'lucide-react';

export interface NavItem {
  name: string;
  path: string;
  icon: LucideIcon;
  /** Restricted to company command roles (מ״פ / סמ״פ). */
  adminOnly?: boolean;
  /** Restricted to the מ״פ only — not even סמ״פ. */
  commanderOnly?: boolean;
}

/**
 * Order matters and is not cosmetic: the mobile bottom nav renders this list
 * as one scrollable row, so whatever sits at the top here is what a
 * commander can reach without scrolling. The first four are the
 * everyday screens; reordering this array reorders that row.
 */
export const navigationItems: NavItem[] = [
  // מ״פ, 28.11.2026: forum, tasks, tracking, then the schedule.
  { name: 'פורום מוביל', path: '/forum', icon: MessageSquare },
  { name: 'משימות ובקרה', path: '/tasks', icon: CheckSquare },
  { name: 'מעקב', path: '/tracking', icon: Table2 },
  { name: 'לו״ז', path: '/schedule', icon: CalendarClock },
  { name: 'לוח מפקד', path: '/dashboard', icon: LayoutDashboard },
  { name: 'חניכה', path: '/mentoring', icon: GraduationCap, commanderOnly: true },
  { name: 'אישור משתמשים', path: '/admin', icon: Shield, adminOnly: true },
  { name: 'פרופיל אישי', path: '/profile', icon: User },
  // מ״פ, 04.12.2026: the help page became a bank of short activities, and
  // the requests page was removed (it was not in use).
  { name: 'מאגר פעילויות', path: '/activities', icon: Lightbulb },
];

/** Modules currently available from navigation and direct URLs. */
export const activeModulePaths = [
  '/forum', '/tasks', '/tracking', '/schedule', '/dashboard',
  '/mentoring', '/admin', '/profile', '/activities',
] as const;

/** Nav items visible to a user, filtered by admin/commander access. */
export function visibleNavItems(isAdmin: boolean, isCompanyCommander = false): NavItem[] {
  return navigationItems.filter(
    (item) =>
      activeModulePaths.includes(item.path as (typeof activeModulePaths)[number]) &&
      (!item.adminOnly || isAdmin) &&
      (!item.commanderOnly || isCompanyCommander),
  );
}
