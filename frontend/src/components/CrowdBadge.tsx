import { Flame, Gauge, Leaf } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { CrowdLevel } from '../types';

export function CrowdBadge({ level, dark = false }: { level: CrowdLevel; dark?: boolean }) {
  const { t } = useLanguage();
  const label = t.crowdLevels[level];

  if (level === 'Low') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
          dark
            ? 'bg-emerald-950/70 text-emerald-300 border border-emerald-700/60'
            : 'bg-[#DCFCE7] text-[#15803D]'
        }`}
      >
        <Leaf className="h-3.5 w-3.5" aria-hidden="true" />
        {label}
      </span>
    );
  }

  if (level === 'Medium') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
          dark
            ? 'bg-amber-950/70 text-amber-300 border border-amber-700/60'
            : 'bg-[#FEF3C7] text-[#B45309]'
        }`}
      >
        <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
        {label}
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
        dark
          ? 'bg-red-950/70 text-red-300 border border-red-700/60'
          : 'bg-[#FEE2E2] text-[#B91C1C]'
      }`}
    >
      <Flame className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </span>
  );
}
