import {
  BellRing,
  CheckCircle2,
  Clock,
  PauseCircle,
  PlayCircle,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { CounterStatus, TokenStatus } from '../types';

export function TokenStatusChip({ status }: { status: TokenStatus }) {
  const { t } = useLanguage();
  const label = t.token.statusLabels[status] ?? status;

  switch (status) {
    case 'waiting':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1 text-xs font-semibold text-[#475569]">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          {label}
        </span>
      );
    case 'called':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#1D4ED8]/30 bg-[#DBEAFE] px-3 py-1 text-xs font-semibold text-[#1D4ED8]">
          <BellRing className="h-3.5 w-3.5" aria-hidden="true" />
          {label}
        </span>
      );
    case 'serving':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#15803D]/30 bg-[#DCFCE7] px-3 py-1 text-xs font-semibold text-[#15803D]">
          <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
          {label}
        </span>
      );
    case 'completed':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#15803D]/30 bg-[#DCFCE7] px-3 py-1 text-xs font-semibold text-[#15803D]">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          {label}
        </span>
      );
    case 'no_show':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#B45309]/30 bg-[#FEF3C7] px-3 py-1 text-xs font-semibold text-[#B45309]">
          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
          {label}
        </span>
      );
    case 'cancelled':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#B91C1C]/30 bg-[#FEE2E2] px-3 py-1 text-xs font-semibold text-[#B91C1C]">
          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
          {label}
        </span>
      );
  }
}

export function CounterStatusChip({ status }: { status: CounterStatus }) {
  if (status === 'open') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#DCFCE7] px-2.5 py-1 text-xs font-semibold text-[#15803D]">
        <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
        Open
      </span>
    );
  }
  if (status === 'paused') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3C7] px-2.5 py-1 text-xs font-semibold text-[#B45309]">
        <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
        Paused
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEE2E2] px-2.5 py-1 text-xs font-semibold text-[#B91C1C]">
      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
      Closed
    </span>
  );
}
