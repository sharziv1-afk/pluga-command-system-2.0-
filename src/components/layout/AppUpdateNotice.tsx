'use client';

import React, { useEffect, useState } from 'react';
import { appUpdateAction } from '@/lib/appUpdate';

const RUNNING = process.env.APP_VERSION;

/** Moves an app left open on the phone to the live build (appUpdate.ts). */
export const AppUpdateNotice: React.FC = () => {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!RUNNING) return;
    let typed = false;
    let hiddenAt = Date.now();
    const onInput = () => { typed = true; };
    const onVisibility = async () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      const awayMs = Date.now() - hiddenAt;
      try {
        const response = await fetch('/api/version', { cache: 'no-store' });
        if (!response.ok) return;
        const { version } = (await response.json()) as { version: string | null };
        const action = appUpdateAction({ running: RUNNING, live: version, typed, awayMs });
        if (action === 'reload') window.location.reload();
        if (action === 'ask') setShow(true);
      } catch {
        // No connection: checked again the next time the app is opened.
      }
    };
    document.addEventListener('input', onInput, true);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  if (!show) return null;

  return (
    <div
      role="status"
      className="flex shrink-0 items-center justify-center gap-3 bg-[var(--color-warning)]/12 px-4 py-2 text-caption font-semibold text-[var(--color-warning)]"
    >
      יש גרסה חדשה של האתר. שמור מה שכתבת ורענן.
      <button type="button" onClick={() => window.location.reload()} className="touch-target min-h-9 rounded-xl border border-current px-3">
        רענן
      </button>
    </div>
  );
};
