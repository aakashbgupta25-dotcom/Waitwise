import { useEffect } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export interface ToastMessage {
  id: number;
  text: string;
  tone?: 'info' | 'success' | 'error';
}

export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}) {
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col gap-2 sm:inset-x-auto sm:top-4 sm:right-4 sm:bottom-auto sm:w-88"
    >
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
}

function ToastItem({
  toast,
  onDismiss,
}: {
  toast: ToastMessage;
  onDismiss: (id: number) => void;
}) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(toast.id), 4000);
    return () => window.clearTimeout(timer);
  }, [toast.id, onDismiss]);

  const tone = toast.tone ?? 'info';
  const colors =
    tone === 'success'
      ? 'border-[#15803D]/30 bg-white text-[#0F172A]'
      : tone === 'error'
        ? 'border-[#B91C1C]/30 bg-white text-[#B91C1C]'
        : 'border-[#E2E8F0] bg-white text-[#0F172A]';

  const Icon =
    tone === 'success' ? CheckCircle2 : tone === 'error' ? AlertCircle : Info;
  const iconColor =
    tone === 'success'
      ? 'text-[#15803D]'
      : tone === 'error'
        ? 'text-[#B91C1C]'
        : 'text-[#1D4ED8]';

  return (
    <div
      className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border p-3.5 shadow-lg ${colors}`}
      role="status"
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} aria-hidden="true" />
      <p className="flex-1 text-sm font-medium">{toast.text}</p>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        className="rounded p-0.5 text-[#475569] hover:bg-[#F8FAFC]"
        aria-label="Dismiss notification"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
