'use client';

import React from 'react';
import { QuickHelp } from '@/components/layout/QuickHelp';
import { ThemeToggle } from '@/components/layout/ThemeToggle';
import { ContrastToggle } from '@/components/layout/ContrastToggle';
import { RefreshButton } from '@/components/layout/RefreshButton';
import { NotificationBell } from '@/components/layout/NotificationBell';
import { useApp } from '@/lib/context/AppContext';

/** Slim mobile top bar. Navigation lives in the bottom nav; this only carries
 *  brand, current context and global toggles. Hidden from tablet up (md+).
 *  Opaque on purpose: it continues the status bar strip above it. */
export const MobileHeader: React.FC = () => {
  const { currentUser } = useApp();

  return (
    <header className="safe-top sticky top-0 z-30 flex w-full select-none items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-3 pb-2.5 text-right md:hidden">
      <div className="flex min-w-0 items-center gap-2">
        <img src="/brand/app-logo.png" alt="סמל גדוד 601" width={32} height={32} className="h-8 w-8 shrink-0 rounded-lg" />
        <span className="truncate text-sm font-bold text-[var(--text-primary)]">
          המפקד
          {/* No room for it beside the five buttons on a phone: it showed as "…". */}
          {currentUser?.assigned_frame && <span className="hidden sm:inline"> · {currentUser.assigned_frame}</span>}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <NotificationBell />
        <RefreshButton />
        <ThemeToggle />
        <ContrastToggle />
        <QuickHelp />
      </div>
    </header>
  );
};
