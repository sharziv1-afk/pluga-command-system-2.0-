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
  // מ״פ, 04.12.2026: forum, tracking, the activities bank, tasks, the
  // dashboard, mentoring — then the screens he did not list, in their old
  // order. (The activities bank replaced the help page the same day, and the
  // requests page was removed: it was not in use.)
  { name: 'פורום מוביל', path: '/forum', icon: MessageSquare },
  { name: 'מעקב', path: '/tracking', icon: Table2 },
  { name: 'מאגר פעילויות', path: '/activities', icon: Lightbulb },
  { name: 'משימות ובקרה', path: '/tasks', icon: CheckSquare },
  { name: 'לוח מפקד', path: '/dashboard', icon: LayoutDashboard },
  { name: 'חניכה', path: '/mentoring', icon: GraduationCap, commanderOnly: true },
  { name: 'לו״ז', path: '/schedule', icon: CalendarClock },
  { name: 'אישור משתמשים', path: '/admin', icon: Shield, adminOnly: true },
  { name: 'פרופיל אישי', path: '/profile', icon: User },
];

/** Modules currently available from navigation and direct URLs. */
export const activeModulePaths = [
  '/forum', '/tracking', '/activities', '/tasks', '/dashboard',
  '/mentoring', '/schedule', '/admin', '/profile',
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
