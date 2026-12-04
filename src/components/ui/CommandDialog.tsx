'use client';

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { X, AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CommandButton } from './CommandButton';
import {
  GENIE_CLOSE_EASING,
  GENIE_CLOSE_MS,
  GENIE_OPEN_EASING,
  GENIE_OPEN_MS,
  GENIE_POINTER_WINDOW_MS,
  genieKeyframes,
  reverseGenieKeyframes,
  type GeniePoint,
} from '@/lib/ui/genie';

// The last tap or click anywhere on the page: the point a window opened by
// it pours out of (src/lib/ui/genie.ts). One listener for the whole app,
// installed the first time a dialog mounts.
let lastPointer: (GeniePoint & { at: number }) | null = null;
let isTrackingPointer = false;
function trackPointer() {
  if (isTrackingPointer || typeof document === 'undefined') return;
  isTrackingPointer = true;
  document.addEventListener(
    'pointerdown',
    event => { lastPointer = { x: event.clientX, y: event.clientY, at: Date.now() }; },
    { capture: true, passive: true },
  );
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

type OverlayVariant = 'dialog' | 'sheet';

interface CommandOverlayProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  variant?: OverlayVariant;
  className?: string;
  /** When false, backdrop click / Escape will not close (e.g. unsaved guard handled by caller). */
  dismissible?: boolean;
  /**
   * id of an element inside `children` that describes the dialog, for callers
   * that render their own description body instead of passing `description`.
   * Without it such a dialog exposes no accessible description at all.
   */
  describedById?: string;
}

/**
 * Accessible modal built on the native <dialog> element:
 * focus trap, Escape-to-close, top-layer stacking and implicit aria-modal
 * come from the platform — no dependency, RTL-safe.
 * variant="sheet" renders a side sheet (desktop) / bottom sheet (mobile).
 */
export const CommandOverlay: React.FC<CommandOverlayProps> = ({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  variant = 'dialog',
  className,
  dismissible = true,
  describedById,
}) => {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();
  // Where this window came out of, kept so it closes back into the same point.
  const originRef = useRef<GeniePoint | null>(null);
  const animationRef = useRef<Animation | null>(null);

  useEffect(() => { trackPointer(); }, []);

  // Most callers clear what the window shows in the same update that closes
  // it (the selected item goes back to null). The last content shown while
  // open is kept for the closing animation only, so the window is sucked
  // away still showing it rather than empty; once closed it is dropped.
  const [lastShown, setLastShown] = useState({ title, description, children, footer });
  const [isClosing, setIsClosing] = useState(false);
  useEffect(() => {
    if (open) setLastShown({ title, description, children, footer });
  }, [open, title, description, children, footer]);
  const view = !open && isClosing ? lastShown : { title, description, children, footer };

  // A layout effect: when the window starts closing, setIsClosing has to
  // swap the kept content in before the browser paints the emptied one.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) {
      if (dialog.open) {
        // Reopened while it was still closing: stop the close where it is.
        if (dialog.classList.contains('is-closing')) {
          animationRef.current?.cancel();
          animationRef.current = null;
          dialog.classList.remove('is-closing');
          setIsClosing(false);
        }
        return;
      }
      const recent = lastPointer && Date.now() - lastPointer.at < GENIE_POINTER_WINDOW_MS ? lastPointer : null;
      const canAnimate = Boolean(recent) && typeof dialog.animate === 'function' && !prefersReducedMotion();
      originRef.current = canAnimate && recent ? { x: recent.x, y: recent.y } : null;
      // .is-genie turns the CSS entrance off; without a tap the old one stays.
      dialog.classList.toggle('is-genie', Boolean(originRef.current));
      dialog.showModal();
      document.body.style.overflow = 'hidden';
      if (originRef.current) {
        animationRef.current = dialog.animate(
          genieKeyframes(dialog.getBoundingClientRect(), originRef.current),
          { duration: GENIE_OPEN_MS, easing: GENIE_OPEN_EASING },
        );
      }
      return;
    }
    if (!dialog.open) return;
    const origin = originRef.current;
    if (!origin || typeof dialog.animate !== 'function' || prefersReducedMotion()) {
      dialog.close();
      return;
    }
    animationRef.current?.cancel();
    dialog.classList.add('is-closing');
    setIsClosing(true);
    const closing = dialog.animate(
      reverseGenieKeyframes(dialog.getBoundingClientRect(), origin),
      { duration: GENIE_CLOSE_MS, easing: GENIE_CLOSE_EASING, fill: 'forwards' },
    );
    animationRef.current = closing;
    let isDone = false;
    const finish = () => {
      if (isDone || animationRef.current !== closing) return;
      isDone = true;
      animationRef.current = null;
      dialog.close();
      dialog.classList.remove('is-closing');
      setIsClosing(false);
      closing.cancel();
    };
    closing.onfinish = finish;
    // A background tab may pause the animation and never finish it: the
    // window still has to close.
    window.setTimeout(finish, GENIE_CLOSE_MS + 80);
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const handleCancel = (event: Event) => {
      event.preventDefault();
      if (dismissible) onClose();
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (!dialog.open || event.key !== 'Escape' || !dismissible) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    const handleClose = () => {
      document.body.style.overflow = '';
    };
    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('keydown', handleEscape, true);
    dialog.addEventListener('close', handleClose);
    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('keydown', handleEscape, true);
      dialog.removeEventListener('close', handleClose);
      document.body.style.overflow = '';
    };
  }, [onClose, dismissible]);

  const handleBackdropClick = (event: React.MouseEvent<HTMLDialogElement>) => {
    if (event.target === ref.current && dismissible) onClose();
  };

  return (
    <dialog
      ref={ref}
      onClick={handleBackdropClick}
      aria-labelledby={titleId}
      aria-describedby={view.description ? descId : describedById}
      className={cn('command-overlay', variant === 'sheet' ? 'command-sheet' : 'command-dialog', className)}
    >
      <div className={cn('flex max-h-[inherit] flex-col', variant === 'sheet' && 'h-full')} dir="rtl">
        <header className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold text-[var(--text-primary)]">{view.title}</h2>
            {view.description && (
              <p id={descId} className="mt-1 text-meta leading-relaxed text-[var(--text-muted-accessible)]">
                {view.description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="touch-target -me-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-muted-accessible)] transition hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--focus-ring)]"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className={cn('min-h-0 flex-1 overflow-y-auto px-5 py-4', variant === 'sheet' && 'custom-scrollbar')}>
          {view.children}
        </div>

        {view.footer && (
          <footer className="safe-bottom flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface)] px-5 py-3">
            {view.footer}
          </footer>
        )}
      </div>
    </dialog>
  );
};

interface CommandConfirmDialogProps {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
}

/** In-app confirm dialog — replaces native window.confirm for a consistent, accessible flow. */
export const CommandConfirmDialog: React.FC<CommandConfirmDialogProps> = ({
  open,
  onCancel,
  onConfirm,
  title,
  description,
  confirmLabel = 'אישור',
  cancelLabel = 'ביטול',
  destructive = false,
  loading = false,
}) => {
  const descriptionId = useId();
  // While the confirmed action is in flight, every dismissal path has to be
  // shut — not just the footer buttons. `dismissible={false}` blocks Escape
  // and the backdrop; the guarded onClose blocks the header's X button, which
  // calls onClose directly. Without this, hitting Escape mid-publish hides the
  // dialog while publishAndCloseForum is still closing the company's reports.
  const handleClose = () => {
    if (!loading) onCancel();
  };

  return (
    <CommandOverlay
      open={open}
      onClose={handleClose}
      dismissible={!loading}
      describedById={descriptionId}
      title={title}
      variant="dialog"
      footer={
        <>
          <CommandButton variant="ghost" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </CommandButton>
          <CommandButton
            variant={destructive ? 'danger' : 'primary'}
            onClick={onConfirm}
            loading={loading}
          >
            {confirmLabel}
          </CommandButton>
        </>
      }
    >
      <div className="flex items-start gap-3">
        {destructive && (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-danger)]/10 text-[var(--color-danger)]">
            <AlertTriangle className="h-5 w-5" />
          </span>
        )}
        <div id={descriptionId} className="text-sm leading-relaxed text-[var(--text-secondary)]">
          {description}
        </div>
      </div>
    </CommandOverlay>
  );
};
