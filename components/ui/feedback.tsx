import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import Modal from './Modal';

/**
 * Toasts and confirm dialogs that replace the browser's alert() and
 * confirm(). Both are plain functions so they can be called from any handler:
 *
 *   toast.success('Saved');  toast.error(errorMessage(e, 'Could not save'));
 *   if (!(await confirmDialog({ title: 'Delete task?', danger: true }))) return;
 *
 * <FeedbackHost /> (mounted once in index.tsx) draws them.
 */

type ToastKind = 'success' | 'error' | 'info';
interface ToastItem { id: number; kind: ToastKind; message: string }

export interface ConfirmOptions {
  title: string;
  message?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button, and Cancel gets the initial focus. */
  danger?: boolean;
}
export interface PromptOptions extends ConfirmOptions {
  placeholder?: string;
  /** Confirm stays disabled until the text is at least this long (trimmed). */
  minLength?: number;
  initialValue?: string;
}
interface ConfirmItem extends ConfirmOptions {
  id: number;
  /** Present for a text prompt. */
  prompt?: PromptOptions;
  resolve: (result: any) => void;
}

let nextId = 1;
let toasts: ToastItem[] = [];
let confirms: ConfirmItem[] = [];
const listeners = new Set<() => void>();
let snapshot = { toasts, confirms };
const emit = () => { snapshot = { toasts, confirms }; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

function dismissToast(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

function pushToast(kind: ToastKind, message: string) {
  const id = nextId++;
  // Keep the last few; an identical message replaces the older copy.
  toasts = [...toasts.filter((t) => t.message !== message), { id, kind, message }].slice(-4);
  emit();
  setTimeout(() => dismissToast(id), kind === 'error' ? 7000 : 4000);
}

export const toast = {
  success: (message: string) => pushToast('success', message),
  error: (message: string) => pushToast('error', message),
  info: (message: string) => pushToast('info', message),
};

/** Resolves true when the user confirms, false on Cancel / Escape / backdrop. */
export function confirmDialog(options: ConfirmOptions | string): Promise<boolean> {
  const opts = typeof options === 'string' ? { title: options } : options;
  return new Promise((resolve) => {
    confirms = [...confirms, { ...opts, id: nextId++, resolve }];
    emit();
  });
}

/** Asks for a line of text. Resolves the trimmed text, or null when cancelled. */
export function promptDialog(options: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => {
    confirms = [...confirms, { ...options, prompt: options, id: nextId++, resolve }];
    emit();
  });
}

function settle(id: number, result: unknown) {
  const item = confirms.find((c) => c.id === id);
  confirms = confirms.filter((c) => c.id !== id);
  emit();
  item?.resolve(result);
}

const TOAST_STYLE: Record<ToastKind, { icon: React.ReactNode; cls: string }> = {
  success: { icon: <CheckCircle2 size={18} className="text-emerald-500 shrink-0" />, cls: 'border-emerald-500' },
  error: { icon: <XCircle size={18} className="text-red-500 shrink-0" />, cls: 'border-red-500' },
  info: { icon: <Info size={18} className="text-blue-500 shrink-0" />, cls: 'border-blue-500' },
};

const ConfirmPanel: React.FC<{ item: ConfirmItem }> = ({ item }) => {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(item.prompt?.initialValue ?? '');
  useEffect(() => {
    if (item.prompt) inputRef.current?.focus();
    else (item.danger ? cancelRef : confirmRef).current?.focus();
  }, [item.danger, item.prompt]);
  const titleId = `confirm-title-${item.id}`;
  const cancel = () => settle(item.id, item.prompt ? null : false);
  const tooShort = !!item.prompt && text.trim().length < (item.prompt.minLength ?? 1);
  const accept = () => { if (!tooShort) settle(item.id, item.prompt ? text.trim() : true); };
  return (
    <Modal onClose={cancel} z={1000} labelledBy={titleId}>
      <div className={`bg-white dark:bg-slate-800 rounded-2xl w-full max-w-sm p-6 shadow-2xl border-t-4 ${item.danger ? 'border-red-600' : 'border-teamColor'}`}>
        <div className="flex items-start gap-3">
          {item.danger && <AlertTriangle size={22} className="text-red-600 shrink-0 mt-0.5" />}
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-black text-slate-900 dark:text-white">{item.title}</h2>
            {item.message && <div className="text-sm text-slate-600 dark:text-slate-300 mt-2 whitespace-pre-line">{item.message}</div>}
          </div>
        </div>
        {item.prompt && (
          <>
            <textarea
              ref={inputRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); accept(); } }}
              placeholder={item.prompt.placeholder}
              aria-labelledby={titleId}
              rows={3}
              className="mt-4 w-full rounded-xl border-2 border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-700 p-3 text-sm text-slate-900 dark:text-white outline-none focus:border-teamColor"
            />
            {item.prompt.minLength && item.prompt.minLength > 1 && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">At least {item.prompt.minLength} characters.</p>
            )}
          </>
        )}
        <div className="flex justify-end gap-2 mt-6">
          <button
            ref={cancelRef}
            onClick={cancel}
            className="px-4 py-2.5 rounded-xl text-sm font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600"
          >
            {item.cancelLabel || 'Cancel'}
          </button>
          <button
            ref={confirmRef}
            onClick={accept}
            disabled={tooShort}
            className={`px-4 py-2.5 rounded-xl text-sm font-bold text-white hover:opacity-90 disabled:opacity-40 ${item.danger ? 'bg-red-600' : 'bg-teamColor'}`}
          >
            {item.confirmLabel || 'OK'}
          </button>
        </div>
      </div>
    </Modal>
  );
};

export const FeedbackHost: React.FC = () => {
  const { toasts: list, confirms: pending } = useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
  return (
    <>
      {pending.map((item) => <ConfirmPanel key={item.id} item={item} />)}
      <div
        className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[1100] flex flex-col gap-2 w-[calc(100%-2rem)] max-w-sm pointer-events-none"
        aria-live="polite"
      >
        {list.map((t) => (
          <div
            key={t.id}
            role={t.kind === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto flex items-start gap-3 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-l-4 ${TOAST_STYLE[t.kind].cls} rounded-xl shadow-2xl px-4 py-3 animate-in slide-in-from-bottom-2 fade-in duration-200`}
          >
            {TOAST_STYLE[t.kind].icon}
            <p className="text-sm font-semibold flex-1 whitespace-pre-line break-words">{t.message}</p>
            <button onClick={() => dismissToast(t.id)} aria-label="Dismiss" className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
              <X size={16} />
            </button>
          </div>
        ))}
      </div>
    </>
  );
};
