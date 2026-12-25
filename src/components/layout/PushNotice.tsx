'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { BellOff, BellRing, Loader2 } from 'lucide-react';
import { useApp } from '@/lib/context/AppContext';
import { enablePush, getPushSupport, isDeviceRegistered, isIosDevice, isStandaloneApp } from '@/lib/push/client';
import {
  PUSH_CHANGED_EVENT,
  pushNoticeFor,
  readPushMemory,
  rememberPushChoice,
  writePushMemory,
  type PushNoticeKind,
} from '@/lib/push/notice';
import { withTimeout } from '@/lib/withTimeout';

const TEXT: Record<PushNoticeKind, { title: string; body: string }> = {
  offer: { title: 'לקבל משימות ותזכורות לטלפון?', body: 'בלי זה, משימה שקיבלת תופיע רק כשתפתח את האתר.' },
  lost: { title: 'ההתראות במכשיר הזה התנתקו', body: 'משימות ותזכורות לא מגיעות לטלפון. לחיצה אחת מחברת מחדש.' },
  blocked: { title: 'ההתראות במכשיר הזה חסומות', body: 'משימות ותזכורות לא מגיעות לטלפון.' },
};

const unblockHelp = () => (isIosDevice()
  ? 'בהגדרות האייפון: התראות ← המפקד ← אפשר התראות.'
  : 'בהגדרות האתר בדפדפן: התראות ← אפשר, ואז לרענן.');

/**
 * On the first screen: offers phone notifications, and warns when this device
 * stopped getting them (lib/push/notice.ts decides). On phones, tablets and
 * the installed app; a computer keeps the button in the profile.
 */
export const PushNotice: React.FC = () => {
  const { currentUser, isOfflineSession } = useApp();
  const userId = currentUser?.id ?? null;
  const [kind, setKind] = useState<PushNoticeKind | null>(null);
  const [isWorking, setIsWorking] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const check = useCallback(async () => {
    if (!userId || isOfflineSession || getPushSupport() !== 'supported') return;
    if (!isStandaloneApp() && !window.matchMedia('(pointer: coarse)').matches) return;
    const registered = await isDeviceRegistered();
    const memory = readPushMemory(userId);
    // A phone that was turned on before this notice existed is remembered too.
    if (registered && memory.choice !== 'on') writePushMemory(userId, { choice: 'on', dismissedAt: null });
    setKind(pushNoticeFor({ permission: Notification.permission, registered, memory, now: Date.now() }));
  }, [userId, isOfflineSession]);

  useEffect(() => {
    const run = () => void check().catch(() => undefined);
    run();
    window.addEventListener(PUSH_CHANGED_EVENT, run);
    return () => window.removeEventListener(PUSH_CHANGED_EVENT, run);
  }, [check]);

  const turnOn = async () => {
    if (!userId) return;
    setIsWorking(true);
    setMessage(null);
    try {
      const result = await withTimeout(enablePush(), 60_000);
      if (result === 'enabled') {
        setMessage({ tone: 'ok', text: 'ההתראות פועלות במכשיר הזה.' });
        rememberPushChoice(userId, 'on');
      } else if (result === 'denied') {
        setMessage({ tone: 'error', text: `לא ניתן אישור להתראות. ${unblockHelp()}` });
      } else {
        setMessage({ tone: 'error', text: 'ההפעלה נכשלה. נסה שוב בעוד רגע.' });
      }
    } catch {
      setMessage({ tone: 'error', text: 'ההפעלה נכשלה. נסה שוב בעוד רגע.' });
    } finally {
      setIsWorking(false);
    }
  };

  const dismiss = () => {
    if (userId && kind) writePushMemory(userId, { ...readPushMemory(userId), dismissedAt: Date.now() });
    setKind(null);
    setMessage(null);
  };

  const isDone = message?.tone === 'ok';
  if (!kind && !isDone) return null;

  const text = kind ? TEXT[kind] : null;
  const isWarning = kind === 'lost' || kind === 'blocked';
  const NoticeIcon = isWarning && !isDone ? BellOff : BellRing;

  return (
    <div
      role="region"
      aria-label="התראות לטלפון"
      dir="rtl"
      className={`mx-auto mb-4 flex w-full max-w-5xl flex-wrap items-center gap-3 rounded-2xl border px-4 py-3 ${
        isWarning && !isDone
          ? 'border-[var(--color-warning)]/25 bg-[var(--color-warning)]/10'
          : 'border-[var(--action)]/35 bg-[var(--action)]/8'
      }`}
    >
      <NoticeIcon
        className={`h-5 w-5 shrink-0 ${isWarning && !isDone ? 'text-[var(--color-warning)]' : 'text-[var(--color-action-on-surface)]'}`}
        aria-hidden
      />
      <div className="min-w-0 flex-1 basis-52">
        {text && !isDone && (
          <>
            <p className="text-sm font-bold text-[var(--text-primary)]">{text.title}</p>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              {text.body}{kind === 'blocked' && ` ${unblockHelp()}`}
            </p>
          </>
        )}
        {message && (
          <p
            role="status"
            className={isDone ? 'text-sm font-bold text-[var(--color-success)]' : 'mt-1 text-xs font-bold text-[var(--color-danger)]'}
          >
            {message.text}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        {!isDone && kind !== 'blocked' && (
          <button
            type="button"
            onClick={() => void turnOn()}
            disabled={isWorking}
            className="touch-target inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[var(--action)] px-4 text-sm font-bold text-white transition hover:bg-[var(--action-hover)] disabled:opacity-60"
          >
            {isWorking && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {kind === 'lost' ? 'חבר מחדש' : 'הפעל התראות'}
          </button>
        )}
        <button
          type="button"
          onClick={dismiss}
          disabled={isWorking}
          className="touch-target inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-[var(--text-secondary)]"
        >
          {isDone ? 'סגור' : 'לא עכשיו'}
        </button>
      </div>
    </div>
  );
};
