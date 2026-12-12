import { WifiOff } from 'lucide-react';
import { STRINGS } from '../i18n/en';

export function OfflineBanner({
  offline,
  lastUpdated,
}: {
  offline: boolean;
  lastUpdated: Date | null;
}) {
  if (!offline) return null;

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#B45309]/30 bg-[#FEF3C7] px-4 py-2.5 text-sm font-medium text-[#B45309]"
    >
      <span className="inline-flex items-center gap-2">
        <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
        {STRINGS.states.reconnecting}
      </span>
      {lastUpdated && (
        <span className="text-xs tabular-nums">
          {STRINGS.states.lastUpdated}: {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
        </span>
      )}
    </div>
  );
}
