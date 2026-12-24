'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/components/layout/PageHeader';
import { GlassCard } from '@/components/ui/GlassCard';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { GlossyButton } from '@/components/ui/GlossyButton';
import { CommandOverlay } from '@/components/ui/CommandDialog';
import { CommandButton } from '@/components/ui/CommandButton';
import { CommandInput, CommandSelect } from '@/components/ui/CommandField';
import { createAuditLog } from '@/lib/audit';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';
import { didRowsUpdate } from '@/lib/supabase/assertUpdated';
import { companyRoleRank } from '@/lib/roleOrder';
import { logSupabaseError } from '@/lib/supabase/error';
import { useApp } from '@/lib/context/AppContext';
import { SearchParamsWatcher, focusItemElement, uuidParam } from '@/lib/notifications/focus';
import { getPermissionLevelForRole, hasAdminAccess, isCompanyCommander } from '@/lib/permissions';
import {
  approvedEditIsValid,
  canEditEmail,
  canManageUser,
  canToggleBlock,
  isPlausibleEmail,
  nextBlockStatus,
  normalizeEmail,
} from '@/lib/adminUserEdits';
import {
  UserCheck,
  UserX,
  UserPlus,
  Clock,
  Database,
  ShieldAlert,
  Loader2,
  Check,
  X,
  Edit2,
  Lock,
  Ban,
  ShieldCheck
} from 'lucide-react';

interface DbUnit {
  id: string;
  name: string;
}

interface DbRole {
  name: string;
}

interface AdminUserProfile {
  id: string;
  auth_user_id: string | null;
  email: string;
  name: string;
  role: string;
  unit_id: string | null;
  commanded_unit_id: string | null;
  permission_level: number;
  role_approval_status: 'pending' | 'approved' | 'rejected';
  status: 'active' | 'pending' | 'blocked' | 'inactive';
  created_at: string;
  units: { name: string } | null;
  commanded_units: { name: string } | null;
}

// Normalize Hebrew gershayim (״) and ASCII double-quote so role strings match
// regardless of which variant was stored at registration time.
function normalizeRoleName(role: string): string {
  return role.replace(/["״]/g, '"').trim();
}

// Membership unit (מסגרת) suggested from the requested role.
function suggestMembershipUnitName(role: string): string | null {
  const n = normalizeRoleName(role);
  const platoon = n.match(/^(?:מ"מ|מ"כ|סמל) ([1-4])/);
  if (platoon) return `מחלקה ${platoon[1]}`;
  if (n === 'מ"פ' || n === 'סמ"פ' || n === 'מש"ד') return 'פלוגה';
  if (n.includes('רס"פ') || n.includes('לוגיסטיקה')) return 'לוגיסטיקה';
  if (n === 'חובש פלוגתי') return 'רפואה';
  if (n === 'קשר פלוגתי') return 'קשר';
  if (n.includes('ב.קוד') || n.includes('נהג')) return 'רכב';
  return null;
}

// Commanded unit (יחידה בפיקוד) suggested only for unit commanders.
function suggestCommandedUnitName(role: string): string | null {
  const n = normalizeRoleName(role);
  if (n === 'מ"פ' || n === 'סמ"פ') return 'פלוגה';
  const platoon = n.match(/^מ"מ ([1-4])/);
  if (platoon) return `מחלקה ${platoon[1]}`;
  return null;
}

export default function AdminPage() {
  const { currentUser, isLoading: isContextLoading } = useApp();
  
  const [profilesList, setProfilesList] = useState<AdminUserProfile[]>([]);
  const [roles, setRoles] = useState<DbRole[]>([]);
  const [units, setUnits] = useState<DbUnit[]>([]);
  
  const [isLoadingData, setIsLoadingData] = useState(true);
  const [isActionSubmitting, setIsActionSubmitting] = useState<string | null>(null);
  const [rlsError, setRlsError] = useState<string | null>(null);
  const [referenceDataError, setReferenceDataError] = useState<string | null>(null);

  // Inline edit state
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editRole, setEditRole] = useState('');
  const [editUnitId, setEditUnitId] = useState<string>('none');
  const [editCommandedUnitId, setEditCommandedUnitId] = useState<string>('none');
  const [editPermissionLevel, setEditPermissionLevel] = useState<number>(0);
  const [editEmail, setEditEmail] = useState('');

  // Block / unblock confirmation
  const [blockTarget, setBlockTarget] = useState<AdminUserProfile | null>(null);

  // Invite new user
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('');
  const [inviteUnitId, setInviteUnitId] = useState('none');
  const [isInviting, setIsInviting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const isAuthorized = Boolean(currentUser && hasAdminAccess(currentUser.role) && currentUser.status === 'approved');
  const adminActor = {
    id: currentUser?.id ?? '',
    permission_level: currentUser?.permission_level ?? 0,
    isCompanyCommander: isCompanyCommander(currentUser?.role),
  };

  const loadAdminData = async () => {
    // Direct URLs must not start admin queries for a non-admin profile.
    // Database RLS remains the authorization boundary.
    if (!isAuthorized) {
      setIsLoadingData(false);
      return;
    }
    setIsLoadingData(true);
    setRlsError(null);
    setReferenceDataError(null);

    try {
      const [
        { data: rolesData, error: rolesError },
        { data: unitsData, error: unitsError },
        { data: usersData, error: usersError }
      ] = await Promise.all([
        supabase.from('roles').select('name').order('permission_level', { ascending: false }),
        supabase.from('units').select('id,name').order('created_at', { ascending: true }),
        supabase.from('users').select('id,auth_user_id,email,name,role,unit_id,commanded_unit_id,permission_level,role_approval_status,status,created_at').order('created_at', { ascending: false })
      ]);

      if (rolesData) setRoles([...rolesData].sort((a, b) => companyRoleRank(a.name) - companyRoleRank(b.name) || a.name.localeCompare(b.name, 'he')));
      if (unitsData) setUnits(unitsData);

      // Reference data (roles/units) feeds the edit dropdowns. A failed load or an
      // empty list leaves those selects silently blank, so surface a non-blocking
      // warning. Distinguish a real load error from an empty result for diagnosis.
      if (rolesError || unitsError) {
        logSupabaseError('Admin reference data fetch error', rolesError || unitsError, {
          roles: !!rolesError,
          units: !!unitsError
        });
        setReferenceDataError('בעיה בטעינת תפקידים/מסגרות — רשימות הבחירה בעריכה עשויות להופיע ריקות. נסה לרענן את הדף; אם הבעיה נמשכת, ייתכן שנדרשת בדיקת הרשאות במערכת.');
      } else if (!rolesData?.length || !unitsData?.length) {
        setReferenceDataError('בעיה בטעינת תפקידים/מסגרות — רשימות הבחירה בעריכה עשויות להופיע ריקות. נסה לרענן את הדף; אם הבעיה נמשכת, ייתכן שנדרשת בדיקת הרשאות במערכת.');
      }

      if (usersError) {
        logSupabaseError('Admin users fetch failed', usersError);
        // "בינתיים אפשר להציג error ברור: נדרשת מדיניות RLS נוספת לניהול משתמשים"
        if (usersError.code === '42501') {
          setRlsError('אין לך הרשאה מתאימה לניהול משתמשים כרגע. פנה למנהל המערכת.');
        } else {
          setRlsError('לא ניתן לטעון את רשימת המשתמשים כרגע. נסה שוב בעוד רגע.');
        }
      } else if (usersData) {
        const unitMap = new Map((unitsData || []).map((unit) => [unit.id, unit.name]));
        const mappedUsers = usersData.map((user) => ({
          ...user,
          units: user.unit_id ? { name: unitMap.get(user.unit_id) || 'לא מזוהה' } : null,
          commanded_units: user.commanded_unit_id
            ? { name: unitMap.get(user.commanded_unit_id) || 'לא מזוהה' }
            : null
        }));

        setProfilesList(mappedUsers as AdminUserProfile[]);
      }
    } catch (err) {
      logSupabaseError('Admin data load failed unexpectedly', err);
      setRlsError('שגיאה בלתי צפויה בטעינת נתוני מנהל.');
    } finally {
      setIsLoadingData(false);
    }
  };

  useEffect(() => {
    if (currentUser) {
      loadAdminData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser, supabase]);

  // Who has phone notifications on (decision ד׳, 05.11.2026). Ids only, and
  // only for מ״פ and סמ״פ (notification_push_users, migration 045); anyone
  // else gets an empty list and sees no mark.
  const [pushUserIds, setPushUserIds] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (!currentUser) return;
    let active = true;
    void (async () => {
      const { data, error } = await supabase.rpc('notification_push_users');
      if (!active) return;
      if (error) {
        logSupabaseError('Push users load failed', error);
        return;
      }
      setPushUserIds(new Set(((data ?? []) as string[])));
    })();
    return () => {
      active = false;
    };
  }, [currentUser, supabase]);

  // "משתמש חדש ממתין לאישור" opens this page at that person (?item=).
  const [focusUserId, setFocusUserId] = useState<string | null>(null);
  useEffect(() => {
    if (!focusUserId || isLoadingData) return;
    focusItemElement(focusUserId);
    setFocusUserId(null);
  }, [focusUserId, isLoadingData]);

  if (isContextLoading || isLoadingData) {
    return (
      <div className="flex h-[50vh] w-full items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-8 w-8 animate-spin text-[var(--color-action-on-surface)]" />
          <span className="text-sm font-semibold text-[var(--text-muted-accessible)]">טוען בקרת גישה פלוגתית...</span>
        </div>
      </div>
    );
  }

  if (!isAuthorized) {
    return (
      <div className="space-y-6 text-right">
        <PageHeader title="אישור מפקדים" subtitle="ניהול הרשאות ואישורי סגל פלוגתי" />
        <GlassCard className="py-12 flex flex-col items-center justify-center text-center text-[var(--text-muted-accessible)]">
          <Lock className="w-12 h-12 mb-3 text-[var(--brand)]" />
          <span className="text-sm font-semibold text-[var(--text-primary)]">אין לך הרשאות גישה למסך זה</span>
          <p className="text-xs text-[var(--text-muted-accessible)] mt-2 max-w-sm leading-relaxed">
            הגישה לפאנל ניהול הרשאות מוגבלת למפקד הפלוגה (מ״פ) או סגנו (סמ״פ) בלבד, ופרופיל המפקד שלך חייב להיות מאושר במערכת.
          </p>
        </GlassCard>
      </div>
    );
  }

  const handleApprove = async (userId: string, role: string) => {
    setIsActionSubmitting(userId);
    setRlsError(null);

    const calculatedLevel = getPermissionLevelForRole(role);
    const targetUser = profilesList.find((p) => p.id === userId);

    // Guardrail: never approve a user that has no valid role or no unit assigned.
    // A placeholder profile (role 'pending'/unsupported, unit_id null) yields permission_level 0.
    // The commander must edit role + unit first, then approve.
    if (!targetUser?.unit_id || calculatedLevel === 0) {
      setRlsError('לא ניתן לאשר משתמש ללא תפקיד תקין ומסגרת. יש ללחוץ "ערוך", להגדיר תפקיד ויחידה, לשמור, ואז לאשר.');
      setIsActionSubmitting(null);
      return;
    }

    try {
      const { data: updatedRows, error } = await supabase
        .from('users')
        .update({
          status: 'active',
          role_approval_status: 'approved',
          permission_level: calculatedLevel,
          updated_at: new Date().toISOString()
        })
        .eq('id', userId)
        .select('id');

      if (error) {
        logSupabaseError('User approval failed', error);
        if (error.code === '42501') {
          setRlsError('אין לך הרשאה מתאימה לניהול משתמשים כרגע. פנה למנהל המערכת.');
        } else {
          setRlsError('הפעולה נכשלה. נסה שוב בעוד רגע.');
        }
        return;
      }
      if (!didRowsUpdate(updatedRows)) {
        setRlsError('אין לך הרשאה מתאימה לאשר את המשתמש הזה.');
        return;
      }

      // Local state update
      setProfilesList(prev =>
        prev.map(p => p.id === userId ? { ...p, status: 'active', role_approval_status: 'approved', permission_level: calculatedLevel } : p)
      );
    } catch (err) {
      logSupabaseError('User approval threw', err);
      setRlsError('שגיאה בלתי צפויה בעת אישור משתמש.');
    } finally {
      setIsActionSubmitting(null);
    }
  };

  const handleReject = async (userId: string) => {
    setIsActionSubmitting(userId);
    setRlsError(null);

    try {
      const { data: updatedRows, error } = await supabase
        .from('users')
        .update({
          status: 'inactive',
          role_approval_status: 'rejected',
          updated_at: new Date().toISOString()
        })
        .eq('id', userId)
        .select('id');

      if (error) {
        logSupabaseError('User rejection failed', error);
        if (error.code === '42501') {
          setRlsError('אין לך הרשאה מתאימה לניהול משתמשים כרגע. פנה למנהל המערכת.');
        } else {
          setRlsError('הפעולה נכשלה. נסה שוב בעוד רגע.');
        }
        return;
      }
      if (!didRowsUpdate(updatedRows)) {
        setRlsError('אין לך הרשאה מתאימה לדחות את המשתמש הזה.');
        return;
      }

      setProfilesList(prev =>
        prev.map(p => p.id === userId ? { ...p, status: 'inactive', role_approval_status: 'rejected' } : p)
      );
    } catch (err) {
      logSupabaseError('User rejection threw', err);
      setRlsError('שגיאה בלתי צפויה בעת דחיית משתמש.');
    } finally {
      setIsActionSubmitting(null);
    }
  };

  const resolveUnitIdByName = (name: string | null) =>
    name ? units.find((u) => u.name === name)?.id ?? null : null;

  const startEditing = (user: AdminUserProfile) => {
    // Match the stored role to the canonical option so the select renders it
    // even if the saved value used a different gershayim/quote variant.
    const canonicalRole = roles.find((r) => normalizeRoleName(r.name) === normalizeRoleName(user.role))?.name ?? user.role;

    setEditingUserId(user.id);
    setEditRole(canonicalRole);
    // DB value wins; otherwise prefill a suggestion derived from the role.
    setEditUnitId(user.unit_id || resolveUnitIdByName(suggestMembershipUnitName(user.role)) || 'none');
    setEditCommandedUnitId(user.commanded_unit_id || resolveUnitIdByName(suggestCommandedUnitName(user.role)) || 'none');
    setEditPermissionLevel(user.permission_level > 0 ? user.permission_level : getPermissionLevelForRole(user.role));
    setEditEmail(user.email);
  };

  const handleRoleChange = (selectedRole: string) => {
    const suggestedUnitId = resolveUnitIdByName(suggestMembershipUnitName(selectedRole));
    const suggestedCommandedUnitId = resolveUnitIdByName(suggestCommandedUnitName(selectedRole));

    setEditRole(selectedRole);
    setEditPermissionLevel(getPermissionLevelForRole(selectedRole));
    // Re-suggest only when the new role maps to a unit; keep current choice otherwise.
    if (suggestedUnitId) setEditUnitId(suggestedUnitId);
    if (suggestedCommandedUnitId) setEditCommandedUnitId(suggestedCommandedUnitId);
  };

  const saveEdit = async (userId: string) => {
    const target = profilesList.find((p) => p.id === userId);
    if (!target || !currentUser) return;
    if (!canManageUser(adminActor, target)) {
      setRlsError('אין לך הרשאה לערוך את המשתמש הזה.');
      return;
    }

    const mappedUnitId = editUnitId === 'none' ? null : editUnitId;
    const mappedCommandedUnitId = editCommandedUnitId === 'none' ? null : editCommandedUnitId;
    const unitName = units.find(u => u.id === mappedUnitId)?.name || null;
    const commandedUnitName = units.find(u => u.id === mappedCommandedUnitId)?.name || null;

    // Same guardrail as approval: an approved profile must keep a unit and a
    // non-zero level, or it keeps access with no scope.
    if (!approvedEditIsValid(target, mappedUnitId, editPermissionLevel)) {
      setRlsError('משתמש מאושר חייב להישאר עם מסגרת ורמת הרשאה גדולה מ-0.');
      return;
    }

    const cleanEmail = normalizeEmail(editEmail);
    const emailChanged = canEditEmail(target) && cleanEmail !== target.email;
    if (emailChanged && !isPlausibleEmail(cleanEmail)) {
      setRlsError('כתובת הדוא״ל אינה תקינה.');
      return;
    }

    setIsActionSubmitting(userId);
    setRlsError(null);

    const changes = {
      role: editRole,
      unit_id: mappedUnitId,
      commanded_unit_id: mappedCommandedUnitId,
      permission_level: editPermissionLevel,
      ...(emailChanged ? { email: cleanEmail } : {}),
    };

    try {
      const { data: updatedRows, error } = await supabase
        .from('users')
        .update({ ...changes, updated_at: new Date().toISOString() })
        .eq('id', userId)
        .select('id');

      if (error) {
        logSupabaseError('Admin profile edit save failed', error);
        if (error.code === '23505') {
          setRlsError('כבר קיים משתמש עם דוא״ל זה במערכת.');
        } else if (error.code === '42501') {
          setRlsError('אין לך הרשאה מתאימה לניהול משתמשים כרגע. פנה למנהל המערכת.');
        } else {
          setRlsError('הפעולה נכשלה. נסה שוב בעוד רגע.');
        }
        return;
      }
      if (!didRowsUpdate(updatedRows)) {
        setRlsError('אין לך הרשאה מתאימה לערוך את המשתמש הזה.');
        return;
      }

      void createAuditLog(supabase, {
        userId: currentUser.id,
        userName: currentUser.full_name,
        userRole: currentUser.role,
        actionType: 'user_updated',
        entityType: 'user',
        entityId: userId,
        previousValue: {
          role: target.role,
          unit_id: target.unit_id,
          commanded_unit_id: target.commanded_unit_id,
          permission_level: target.permission_level,
          ...(emailChanged ? { email: target.email } : {}),
        },
        newValue: changes,
      });

      setProfilesList(prev =>
        prev.map(p => p.id === userId ? {
          ...p,
          ...changes,
          units: unitName ? { name: unitName } : null,
          commanded_units: commandedUnitName ? { name: commandedUnitName } : null
        } : p)
      );
      setEditingUserId(null);
    } catch (err) {
      logSupabaseError('Admin profile edit threw', err);
      setRlsError('שגיאה בלתי צפויה בעת שמירת שינויים.');
    } finally {
      setIsActionSubmitting(null);
    }
  };

  const confirmToggleBlock = async () => {
    const target = blockTarget;
    if (!target || !currentUser) return;
    if (!canManageUser(adminActor, target) || !canToggleBlock(target)) {
      setRlsError('אין לך הרשאה לשנות את מצב החסימה של המשתמש הזה.');
      setBlockTarget(null);
      return;
    }

    const nextStatus = nextBlockStatus(target.status);
    setIsActionSubmitting(target.id);
    setRlsError(null);

    try {
      const { data: updatedRows, error } = await supabase
        .from('users')
        .update({ status: nextStatus, updated_at: new Date().toISOString() })
        .eq('id', target.id)
        .select('id');

      if (error) {
        logSupabaseError('User block toggle failed', error);
        setRlsError(error.code === '42501'
          ? 'אין לך הרשאה מתאימה לניהול משתמשים כרגע. פנה למנהל המערכת.'
          : 'הפעולה נכשלה. נסה שוב בעוד רגע.');
        return;
      }
      if (!didRowsUpdate(updatedRows)) {
        setRlsError('אין לך הרשאה מתאימה לשנות את מצב החסימה של המשתמש הזה.');
        return;
      }

      void createAuditLog(supabase, {
        userId: currentUser.id,
        userName: currentUser.full_name,
        userRole: currentUser.role,
        actionType: nextStatus === 'blocked' ? 'user_blocked' : 'user_unblocked',
        entityType: 'user',
        entityId: target.id,
        previousValue: { status: target.status },
        newValue: { status: nextStatus },
      });

      setProfilesList(prev => prev.map(p => p.id === target.id ? { ...p, status: nextStatus } : p));
    } catch (err) {
      logSupabaseError('User block toggle threw', err);
      setRlsError('שגיאה בלתי צפויה בעת שינוי מצב החסימה.');
    } finally {
      setIsActionSubmitting(null);
      setBlockTarget(null);
    }
  };

  const openInvite = () => {
    setInviteName('');
    setInviteEmail('');
    setInviteRole(roles[0]?.name ?? '');
    setInviteUnitId(resolveUnitIdByName(suggestMembershipUnitName(roles[0]?.name ?? '')) ?? 'none');
    setInviteError(null);
    setIsInviteOpen(true);
  };

  const handleInviteRoleChange = (selectedRole: string) => {
    setInviteRole(selectedRole);
    const suggestedUnitId = resolveUnitIdByName(suggestMembershipUnitName(selectedRole));
    if (suggestedUnitId) setInviteUnitId(suggestedUnitId);
  };

  const handleInviteSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isInviting || !currentUser) return;

    const cleanName = inviteName.trim();
    const cleanEmail = inviteEmail.trim().toLowerCase();
    if (!cleanName || !cleanEmail || !inviteRole) {
      setInviteError('שם, דוא״ל ותפקיד הם שדות חובה.');
      return;
    }

    setIsInviting(true);
    setInviteError(null);

    try {
      const mappedUnitId = inviteUnitId === 'none' ? null : inviteUnitId;
      const { data: created, error: insertError } = await supabase
        .from('users')
        .insert({
          email: cleanEmail,
          name: cleanName,
          role: inviteRole,
          unit_id: mappedUnitId,
          permission_level: 0,
          has_completed_onboarding: true,
          role_approval_status: 'pending',
          status: 'pending',
        })
        .select('id')
        .single<{ id: string }>();

      if (insertError || !created) {
        if (insertError?.code === '23505') {
          setInviteError('כבר קיים משתמש עם דוא״ל זה במערכת.');
        } else if (insertError?.code === '42501') {
          setInviteError('אין לך הרשאה להוסיף משתמשים כרגע.');
        } else {
          logSupabaseError('User invite failed', insertError);
          setInviteError('לא הצלחנו להוסיף את המשתמש. נסה שוב בעוד רגע.');
        }
        return;
      }

      void createAuditLog(supabase, {
        userId: currentUser.id,
        userName: currentUser.full_name,
        userRole: currentUser.role,
        actionType: 'user_invited',
        entityType: 'user',
        entityId: created.id,
        previousValue: null,
        newValue: { email: cleanEmail, name: cleanName, role: inviteRole },
      });

      setIsInviteOpen(false);
      await loadAdminData();
    } catch (err) {
      logSupabaseError('User invite threw', err);
      setInviteError('שגיאה בלתי צפויה בעת הוספת המשתמש.');
    } finally {
      setIsInviting(false);
    }
  };

  const linkStatusLabel = (user: AdminUserProfile) =>
    user.auth_user_id ? 'מחובר לכניסה' : 'טרם התחבר';

  const renderEditor = (req: AdminUserProfile) => (
    <div className="space-y-4">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
        <span className="text-xs font-semibold text-[var(--text-primary)]">עריכת פרטי סגל: {req.name}</span>
        <GlossyButton variant="slate" size="sm" onClick={() => setEditingUserId(null)}>
          <X className="w-3 h-3" />
          ביטול
        </GlossyButton>
      </div>

      <label className="block space-y-1.5">
        <span className="block text-caption font-semibold text-[var(--text-secondary)]">דוא״ל</span>
        {canEditEmail(req) ? (
          <input
            type="email"
            dir="ltr"
            value={editEmail}
            onChange={(e) => setEditEmail(e.target.value)}
            className="touch-target command-input min-h-10 w-full font-mono text-xs"
          />
        ) : (
          <span className="block text-xs font-mono text-[var(--text-muted-accessible)]" dir="ltr">
            {req.email}
          </span>
        )}
        <span className="block text-caption text-[var(--text-muted-accessible)]">
          {canEditEmail(req)
            ? 'אפשר לשנות כל עוד המשתמש טרם התחבר. הכניסה תתאפשר רק מהכתובת השמורה כאן.'
            : 'המשתמש כבר מחובר לכניסה, ולכן לא ניתן לשנות את הדוא״ל.'}
        </span>
      </label>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className="block space-y-1.5">
          <span className="block text-caption font-semibold text-[var(--text-secondary)]">תפקיד</span>
          <select
            value={editRole}
            onChange={(e) => handleRoleChange(e.target.value)}
            className="touch-target command-select min-h-10 text-xs"
          >
            {roles.map((r) => (
              <option key={r.name} value={r.name}>
                {r.name}
              </option>
            ))}
          </select>
        </label>

        <label className="block space-y-1.5">
          <span className="block text-caption font-semibold text-[var(--text-secondary)]">מסגרת</span>
          <select
            value={editUnitId}
            onChange={(e) => setEditUnitId(e.target.value)}
            className="touch-target command-select min-h-10 text-xs"
          >
            <option value="none">ללא</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </label>

        <label className="block space-y-1.5">
          <span className="block text-caption font-semibold text-[var(--text-secondary)]">יחידה בפיקוד</span>
          <select
            value={editCommandedUnitId}
            onChange={(e) => setEditCommandedUnitId(e.target.value)}
            className="touch-target command-select min-h-10 text-xs"
          >
            <option value="none">-- ללא --</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </label>

        <label className="block space-y-1.5">
          <span className="block text-caption font-semibold text-[var(--text-secondary)]">רמת הרשאה</span>
          <input
            type="number"
            min="0"
            max="100"
            value={editPermissionLevel}
            onChange={(e) => setEditPermissionLevel(Number(e.target.value))}
            className="touch-target command-input min-h-10 text-center font-mono text-xs"
          />
        </label>
      </div>

      <div className="flex justify-end gap-2">
        <GlossyButton
          variant="cyan"
          size="sm"
          disabled={isActionSubmitting === req.id}
          onClick={() => saveEdit(req.id)}
        >
          {isActionSubmitting === req.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
          שמור שינויים
        </GlossyButton>
      </div>
    </div>
  );

  const activeRequests = profilesList.filter(r => r.role_approval_status === 'pending');
  const pastRequests = profilesList.filter(r => r.role_approval_status !== 'pending');

  return (
    <div className="space-y-6 text-right">
      <SearchParamsWatcher onChange={params => setFocusUserId(uuidParam(params, 'item'))} />
      {/* Page Header */}
      <PageHeader
        title="ניהול הרשאות ואישור מפקדים"
        subtitle="בקרת גישה פלוגתית מאובטחת. כאן מפקד הפלוגה (המ״פ) או הסמ״פ מאשרים בקשות הצטרפות של מפקדים וסגל המפל״ג למערכת."
        actions={
          <GlossyButton variant="orange" size="sm" onClick={openInvite}>
            <UserPlus className="h-4 w-4" />
            הוסף משתמש חדש
          </GlossyButton>
        }
      />

      <CommandOverlay
        open={isInviteOpen}
        onClose={() => setIsInviteOpen(false)}
        title="הוספת משתמש חדש"
        description="המשתמש ייכנס בעצמו בעמוד ההתחברות עם המייל הזה — אין צורך בסיסמה. הוא יופיע כאן ממתין לאישורך."
        variant="sheet"
        dismissible={!isInviting}
        footer={
          <>
            <CommandButton variant="ghost" onClick={() => setIsInviteOpen(false)} disabled={isInviting}>
              ביטול
            </CommandButton>
            <CommandButton type="submit" form="invite-user-form" variant="primary" loading={isInviting}>
              הוסף משתמש
            </CommandButton>
          </>
        }
      >
        <form id="invite-user-form" onSubmit={handleInviteSubmit} className="space-y-4">
          {inviteError && (
            <div className="rounded-xl border border-[var(--color-danger)]/25 bg-[var(--color-danger)]/10 px-3.5 py-2.5 text-sm font-bold text-[var(--color-danger)]" role="alert">
              {inviteError}
            </div>
          )}
          <CommandInput
            label="שם מלא ודרגה"
            required
            value={inviteName}
            onChange={e => setInviteName(e.target.value)}
            placeholder='לדוגמה: סג"ם רועי לוי'
            disabled={isInviting}
          />
          <CommandInput
            label="דוא״ל"
            type="email"
            dir="ltr"
            required
            value={inviteEmail}
            onChange={e => setInviteEmail(e.target.value)}
            placeholder="commander@example.com"
            disabled={isInviting}
          />
          <CommandSelect label="תפקיד" required value={inviteRole} onChange={e => handleInviteRoleChange(e.target.value)} disabled={isInviting}>
            {roles.map(r => <option key={r.name} value={r.name}>{r.name}</option>)}
          </CommandSelect>
          <CommandSelect label="מסגרת" value={inviteUnitId} onChange={e => setInviteUnitId(e.target.value)} disabled={isInviting}>
            <option value="none">ללא</option>
            {units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
          </CommandSelect>
        </form>
      </CommandOverlay>

      <CommandOverlay
        open={blockTarget !== null}
        onClose={() => setBlockTarget(null)}
        title={blockTarget?.status === 'blocked' ? 'ביטול חסימה' : 'חסימת משתמש'}
        description={blockTarget?.status === 'blocked'
          ? `${blockTarget?.name ?? ''} יקבל שוב גישה לפי התפקיד והמסגרת השמורים.`
          : `${blockTarget?.name ?? ''} יאבד מיד את הגישה לכל הנתונים. הפרופיל, הדוחות וההיסטוריה נשמרים, ואפשר לבטל את החסימה בכל עת.`}
        dismissible={isActionSubmitting === null}
        footer={
          <>
            <CommandButton variant="ghost" onClick={() => setBlockTarget(null)} disabled={isActionSubmitting !== null}>
              ביטול
            </CommandButton>
            <CommandButton
              variant={blockTarget?.status === 'blocked' ? 'primary' : 'danger'}
              onClick={confirmToggleBlock}
              loading={isActionSubmitting !== null}
            >
              {blockTarget?.status === 'blocked' ? 'בטל חסימה' : 'חסום משתמש'}
            </CommandButton>
          </>
        }
      >
        <span className="sr-only">אישור שינוי מצב חסימה</span>
      </CommandOverlay>

      {rlsError && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--color-danger)]/25 bg-[var(--color-danger)]/10 px-4 py-3 text-sm leading-relaxed text-[var(--color-danger)]">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{rlsError}</span>
        </div>
      )}

      {referenceDataError && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--color-warning)]/25 bg-[var(--color-warning)]/10 px-4 py-3 text-sm leading-relaxed text-[var(--color-warning)]">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{referenceDataError}</span>
        </div>
      )}

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Pending Requests Column */}
        <div className="lg:col-span-2 space-y-4">
          <h2 className="text-xs font-semibold text-[var(--text-muted-accessible)] flex items-center gap-2">
            <Clock className="w-4 h-4 text-[var(--color-action-on-surface)]" />
            בקשות גישה ממתינות לאישור ({activeRequests.length})
          </h2>

          {activeRequests.length === 0 ? (
            <GlassCard className="py-12 flex flex-col items-center justify-center text-center text-[var(--text-muted-accessible)]">
              <UserCheck className="w-8 h-8 mb-3 text-[var(--text-muted-accessible)]" />
              <span className="text-xs font-semibold text-[var(--text-muted-accessible)]">אין בקשות גישה ממתינות</span>
              <p className="text-caption text-[var(--text-muted-accessible)] mt-1">כל בקשות המפקדים והסגל טופלו ואושרו בהצלחה.</p>
            </GlassCard>
          ) : (
            <div className="space-y-3">
              {activeRequests.map((req) => (
                <GlassCard key={req.id} data-item-id={req.id} glow="orange" className="p-5 flex flex-col gap-4">
                  {editingUserId === req.id ? (
                    renderEditor(req)
                  ) : (
                    /* Default View Mode */
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-2">
                        <div className="flex items-center gap-2.5">
                          <span className="text-sm font-semibold text-[var(--text-primary)]">{req.name}</span>
                          <StatusBadge status={req.role_approval_status} />
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-[var(--text-muted-accessible)] font-bold">
                          <span>תפקיד: <strong className="text-[var(--brand)]">{req.role}</strong></span>
                          <span>•</span>
                          <span>מסגרת: <strong className="text-[var(--text-primary)]">{req.units?.name || 'פלוגה'}</strong></span>
                          {req.commanded_unit_id && (
                            <>
                              <span>•</span>
                              <span>בפיקוד: <strong className="text-[var(--text-primary)]">{req.commanded_units?.name || 'לא מזוהה'}</strong></span>
                            </>
                          )}
                          <span>•</span>
                          <span>דוא״ל: <strong className="text-[var(--text-muted-accessible)] font-mono">{req.email}</strong></span>
                          <span>•</span>
                          <span>הרשאה: <strong className="text-[var(--text-primary)] font-mono">{req.permission_level}</strong></span>
                          <span>•</span>
                          <span>{linkStatusLabel(req)}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 self-end sm:self-center">
                        <GlossyButton
                          variant="slate"
                          size="sm"
                          onClick={() => startEditing(req)}
                          disabled={isActionSubmitting !== null}
                          className="border-[var(--border-strong)] text-[var(--text-muted-accessible)] hover:text-[var(--text-primary)]"
                        >
                          <Edit2 className="w-3 h-3" />
                          ערוך
                        </GlossyButton>

                        <GlossyButton 
                          variant="slate" 
                          size="sm" 
                          disabled={isActionSubmitting !== null}
                          onClick={() => handleReject(req.id)}
                          className="border-[var(--color-danger)]/25 text-[var(--color-danger)] hover:bg-[var(--color-danger)]/10 hover:text-[var(--color-danger)] hover:border-[var(--color-danger)]/25"
                        >
                          {isActionSubmitting === req.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserX className="w-3.5 h-3.5" />}
                          דחה
                        </GlossyButton>

                        <GlossyButton 
                          variant="orange" 
                          size="sm" 
                          disabled={isActionSubmitting !== null}
                          onClick={() => handleApprove(req.id, req.role)}
                        >
                          {isActionSubmitting === req.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserCheck className="w-3.5 h-3.5" />}
                          אשר מפקד
                        </GlossyButton>
                      </div>
                    </div>
                  )}
                </GlassCard>
              ))}
            </div>
          )}
        </div>

        {/* History Column */}
        <div className="space-y-4">
          <h2 className="text-xs font-semibold text-[var(--text-muted-accessible)] flex items-center gap-2">
            <Database className="w-4 h-4 text-cyan-500" />
            מפקדים וסגל שאושרו / נדחו
          </h2>

          <div className="space-y-3">
            {pastRequests.length === 0 ? (
              <p className="text-center text-xs font-bold text-[var(--text-muted-accessible)] py-6">טרם טופלו מפקדים</p>
            ) : (
              pastRequests.map((req) => {
                const manageable = canManageUser(adminActor, req);
                return (
                  <GlassCard key={req.id} data-item-id={req.id} className="p-4 bg-[var(--tactical-glass)] border-[var(--border-subtle)]" glow="none">
                    {editingUserId === req.id ? (
                      renderEditor(req)
                    ) : (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className="space-y-1">
                            <span className="block text-xs font-semibold text-[var(--text-primary)]">{req.name}</span>
                            <span className="block text-caption text-[var(--text-muted-accessible)] font-bold">
                              {req.role} • {req.units?.name || 'פלוגה'}
                              {req.commanded_unit_id ? ` • בפיקוד: ${req.commanded_units?.name || 'לא מזוהה'}` : ''}
                              {' '}• הרשאה {req.permission_level}
                            </span>
                            <span className="block text-caption text-[var(--text-muted-accessible)]">
                              {linkStatusLabel(req)}
                              {pushUserIds && req.role_approval_status === 'approved' && req.status !== 'blocked' && (
                                <> • {pushUserIds.has(req.id) ? 'התראות לטלפון: פעילות' : 'התראות לטלפון: לא הופעלו'}</>
                              )}
                              {canEditEmail(req) && (
                                <> • <span className="font-mono" dir="ltr">{req.email}</span></>
                              )}
                            </span>
                          </div>
                          <StatusBadge status={req.status === 'blocked' ? 'blocked' : req.role_approval_status} />
                        </div>

                        {manageable && (
                          <div className="flex flex-wrap justify-end gap-2">
                            <GlossyButton
                              variant="slate"
                              size="sm"
                              onClick={() => startEditing(req)}
                              disabled={isActionSubmitting !== null}
                              className="border-[var(--border-strong)] text-[var(--text-muted-accessible)] hover:text-[var(--text-primary)]"
                            >
                              <Edit2 className="w-3 h-3" />
                              ערוך
                            </GlossyButton>
                            {canToggleBlock(req) && (
                              <GlossyButton
                                variant="slate"
                                size="sm"
                                onClick={() => setBlockTarget(req)}
                                disabled={isActionSubmitting !== null}
                                className={req.status === 'blocked'
                                  ? 'border-[var(--border-strong)] text-[var(--text-muted-accessible)] hover:text-[var(--text-primary)]'
                                  : 'border-[var(--color-danger)]/25 text-[var(--color-danger)] hover:bg-[var(--color-danger)]/10 hover:text-[var(--color-danger)] hover:border-[var(--color-danger)]/25'}
                              >
                                {isActionSubmitting === req.id
                                  ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  : req.status === 'blocked' ? <ShieldCheck className="w-3.5 h-3.5" /> : <Ban className="w-3.5 h-3.5" />}
                                {req.status === 'blocked' ? 'בטל חסימה' : 'חסום'}
                              </GlossyButton>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </GlassCard>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
