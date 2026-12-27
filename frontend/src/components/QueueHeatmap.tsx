import { useCallback, useEffect } from 'react';
import { Activity, AlertCircle, Clock, RefreshCw, Users } from 'lucide-react';
import { api, usePolling } from '../api/client';
import type { HeatmapCounter, HeatmapData, HeatmapLoadCategory } from '../types';
import { CounterStatusChip } from './StatusChip';

interface LoadStyle {
  card: string;
  badge: string;
  bar: string;
  dot: string;
}

const LOAD_STYLES: Record<HeatmapLoadCategory, LoadStyle> = {
  'Low Load': {
    card: 'border-emerald-200 bg-emerald-50/40',
    badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    bar: 'bg-emerald-600',
    dot: 'bg-emerald-600',
  },
  'Medium Load': {
    card: 'border-amber-200 bg-amber-50/50',
    badge: 'bg-amber-100 text-amber-800 border-amber-200',
    bar: 'bg-amber-500',
    dot: 'bg-amber-500',
  },
  'High Load': {
    card: 'border-red-200 bg-red-50/50',
    badge: 'bg-red-100 text-red-800 border-red-200',
    bar: 'bg-red-600',
    dot: 'bg-red-600',
  },
  Idle: {
    card: 'border-blue-200 bg-blue-50/40',
    badge: 'bg-blue-100 text-blue-800 border-blue-200',
    bar: 'bg-blue-600',
    dot: 'bg-blue-600',
  },
  Unavailable: {
    card: 'border-slate-200 bg-slate-100/80 opacity-85',
    badge: 'bg-slate-200 text-slate-700 border-slate-300',
    bar: 'bg-slate-400',
    dot: 'bg-slate-500',
  },
};

const LEGEND_ORDER: HeatmapLoadCategory[] = [
  'Low Load',
  'Medium Load',
  'High Load',
  'Idle',
  'Unavailable',
];

export function QueueHeatmap({ refreshTrigger = 0 }: { refreshTrigger?: number }) {
  const fetchHeatmap = useCallback(() => api.getHeatmap(), []);
  const { data, loading, error, refresh } = usePolling<HeatmapData>(fetchHeatmap, 3000);

  useEffect(() => {
    if (refreshTrigger > 0) {
      void refresh();
    }
  }, [refreshTrigger, refresh]);

  return (
    <section
      aria-label="Live Queue Heatmap"
      className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow sm:p-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            <h2 className="text-base font-semibold text-[#0F172A]">Live Queue Heatmap</h2>
          </div>
          <p className="mt-0.5 text-xs text-[#475569]">
            Real-time load score (0–100) from waiting queue length, estimated wait, and counter availability.
          </p>
        </div>

        {/* Colour Legend */}
        <div className="flex flex-wrap items-center gap-2" aria-label="Heatmap load legend">
          {LEGEND_ORDER.map((category) => {
            const style = LOAD_STYLES[category];
            return (
              <span
                key={category}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-[11px] font-medium text-[#0F172A]"
              >
                <span className={`h-2.5 w-2.5 rounded-full ${style.dot}`} aria-hidden="true" />
                {category}
              </span>
            );
          })}
        </div>
      </div>

      {/* Loading state */}
      {loading && !data && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-44 animate-pulse rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]"
            />
          ))}
        </div>
      )}

      {/* Error state */}
      {error && !data && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#B91C1C]/30 bg-[#FEE2E2]/40 p-4 text-sm text-[#B91C1C]">
          <span className="inline-flex items-center gap-2 font-medium">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </span>
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* Empty state */}
      {data && data.counters.length === 0 && (
        <div className="mt-4 rounded-xl border border-dashed border-[#E2E8F0] bg-[#F8FAFC] p-6 text-center text-sm text-[#475569]">
          No counters configured yet. Add counters in Counters &amp; Services to view the heatmap.
        </div>
      )}

      {/* Counter Cards */}
      {data && data.counters.length > 0 && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {data.counters.map((counter) => (
            <HeatmapCard key={counter.counter_id} counter={counter} />
          ))}
        </div>
      )}
    </section>
  );
}

function HeatmapCard({ counter }: { counter: HeatmapCounter }) {
  const style = LOAD_STYLES[counter.load_category];

  return (
    <div className={`flex flex-col justify-between rounded-xl border p-4 ${style.card}`}>
      <div>
        {/* Header: Counter name + number + status */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-base font-bold text-[#0F172A]">{counter.counter_name}</span>
              <span className="rounded bg-white/80 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#475569] border border-[#E2E8F0]">
                #{counter.counter_id}
              </span>
            </div>
          </div>
          <CounterStatusChip status={counter.status} />
        </div>

        {/* Load Category & Score */}
        <div className="mt-3 flex items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${style.badge}`}
          >
            <span className={`h-2 w-2 rounded-full ${style.dot}`} aria-hidden="true" />
            {counter.load_category}
          </span>
          <span className="text-sm font-extrabold tabular-nums text-[#0F172A]">
            {counter.load_score}
            <span className="text-xs font-medium text-[#475569]">/100</span>
          </span>
        </div>

        {/* Load progress bar */}
        <div
          className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/90 border border-[#E2E8F0]"
          role="progressbar"
          aria-valuenow={counter.load_score}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${counter.counter_name} load score ${counter.load_score} out of 100`}
        >
          <div
            className={`h-full rounded-full transition-all duration-200 ${style.bar}`}
            style={{ width: `${counter.is_available ? counter.load_score : 100}%` }}
          />
        </div>

        {/* Queue metrics */}
        <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-lg border border-[#E2E8F0] bg-white/90 px-2.5 py-2">
            <div className="flex items-center gap-1 text-[#475569]">
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Waiting</span>
            </div>
            <div className="mt-0.5 text-sm font-bold tabular-nums text-[#0F172A]">
              {counter.waiting_count}
            </div>
          </div>
          <div className="rounded-lg border border-[#E2E8F0] bg-white/90 px-2.5 py-2">
            <div className="flex items-center gap-1 text-[#475569]">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Est. wait</span>
            </div>
            <div className="mt-0.5 text-sm font-bold tabular-nums text-[#0F172A]">
              {counter.is_available
                ? `~${Math.round(counter.estimated_wait_minutes)} min`
                : 'Unavailable'}
            </div>
          </div>
        </div>
      </div>

      {/* Supported Services */}
      <div className="mt-3 flex flex-wrap gap-1">
        {counter.supported_services.length === 0 ? (
          <span className="text-[11px] text-[#475569]">No services assigned</span>
        ) : (
          counter.supported_services.map((svc) => (
            <span
              key={svc.id}
              className="rounded border border-[#E2E8F0] bg-white/90 px-2 py-0.5 text-[11px] font-medium text-[#475569]"
            >
              {svc.name}
            </span>
          ))
        )}
      </div>
    </div>
  );
}
