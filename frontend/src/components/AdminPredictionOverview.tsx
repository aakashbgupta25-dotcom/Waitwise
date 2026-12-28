import { useCallback, useEffect } from 'react';
import { Clock, Gauge, Info, Layers, ShieldCheck } from 'lucide-react';
import { api, usePolling } from '../api/client';
import type { PredictionOverview } from '../types';

export function AdminPredictionOverview({ refreshTrigger = 0 }: { refreshTrigger?: number }) {
  const fetchOverview = useCallback(() => api.getPredictionOverview(), []);
  const { data, loading, error, refresh } = usePolling<PredictionOverview>(fetchOverview, 4000);

  useEffect(() => {
    if (refreshTrigger > 0) {
      void refresh();
    }
  }, [refreshTrigger, refresh]);

  return (
    <section
      aria-label="Wait Time Prediction Overview"
      className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            <h2 className="text-base font-semibold text-[#0F172A]">
              Smart Wait Time Prediction Overview
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-[#475569]">
            Live queue predictions, longest-wait services, and measured prediction accuracy.
          </p>
        </div>
        {data && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1 text-xs font-medium text-[#0F172A]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
            Evaluated samples: <strong className="tabular-nums">{data.accuracy.evaluated_count}</strong>
          </span>
        )}
      </div>

      {loading && !data && (
        <div className="mt-4 h-40 animate-pulse rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]" />
      )}

      {error && !data && (
        <div className="mt-4 rounded-xl border border-[#B91C1C]/30 bg-[#FEE2E2]/40 p-4 text-sm text-[#B91C1C]">
          {error}
        </div>
      )}

      {data && (
        <div className="mt-4 space-y-4">
          {/* Top Summary Metrics */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
              <div className="text-xs font-medium text-[#475569]">Avg Predicted Wait</div>
              <div className="mt-1 text-2xl font-extrabold tabular-nums text-[#0F172A]">
                {data.avg_predicted_wait_minutes !== null
                  ? `${data.avg_predicted_wait_minutes} min`
                  : '—'}
              </div>
            </div>

            <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
              <div className="text-xs font-medium text-[#475569]">Active Predicted Tokens</div>
              <div className="mt-1 text-2xl font-extrabold tabular-nums text-[#0F172A]">
                {data.active_tokens_count}
              </div>
              <div className="text-[11px] tabular-nums text-[#475569]">
                {data.waiting_tokens_count} waiting
              </div>
            </div>

            <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
              <div className="text-xs font-medium text-[#475569]">Initial Prediction MAE</div>
              <div className="mt-1 text-2xl font-extrabold tabular-nums text-[#1D4ED8]">
                {data.accuracy.has_sufficient_data && data.accuracy.mae_minutes !== null
                  ? `${data.accuracy.mae_minutes} min`
                  : 'Pending'}
              </div>
              <div className="text-[11px] text-[#475569]">
                {data.accuracy.has_sufficient_data
                  ? `At-creation estimate vs actual (${data.accuracy.evaluated_count} tokens)`
                  : `Needs ${data.accuracy.min_samples_required} completed tokens (${data.accuracy.evaluated_count}/${data.accuracy.min_samples_required})`}
              </div>
            </div>

            <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
              <div className="text-xs font-medium text-[#475569]">Initial Pred vs Actual Avg</div>
              <div className="mt-1 text-lg font-extrabold tabular-nums text-[#0F172A]">
                {data.accuracy.has_sufficient_data &&
                data.accuracy.avg_predicted_minutes !== null &&
                data.accuracy.avg_actual_minutes !== null
                  ? `${data.accuracy.avg_predicted_minutes}m vs ${data.accuracy.avg_actual_minutes}m`
                  : 'Insufficient data'}
              </div>
              <div className="text-[11px] text-[#475569]">
                {data.accuracy.has_sufficient_data
                  ? 'Initial snapshot vs actual wait'
                  : 'No fake accuracy shown'}
              </div>
            </div>
          </div>

          {/* Services & Counter Workloads */}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#475569]">
                <Layers className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                Longest Predicted Wait by Service
              </div>
              <div className="mt-3 space-y-2">
                {data.longest_wait_services.map((svc) => (
                  <div
                    key={svc.service_id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-bold text-[#0F172A]">{svc.service_name}</span>
                      <span className="ml-2 text-[#475569]">
                        ({svc.active_waiting_count} waiting ·{' '}
                        {svc.using_historical_avg
                          ? `${svc.historical_sample_count} hist. samples`
                          : 'default fallback'}
                        )
                      </span>
                    </div>
                    <span className="font-bold tabular-nums text-[#1D4ED8]">
                      max {svc.max_predicted_wait_minutes}m
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#475569]">
                <Gauge className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                Counter Workload Ranking
              </div>
              <div className="mt-3 space-y-2">
                {data.high_workload_counters.map((ctr) => (
                  <div
                    key={ctr.counter_id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-bold text-[#0F172A]">{ctr.counter_name}</span>
                      <span className="ml-2 text-[#475569]">
                        {ctr.status.toUpperCase()} · {ctr.waiting_count} waiting
                      </span>
                    </div>
                    <span className="font-bold tabular-nums text-[#0F172A]">
                      ~{Math.round(ctr.estimated_wait_minutes)} min
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Recent Evaluated Comparisons (if any) */}
          {data.accuracy.recent_comparisons.length > 0 && (
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
              <div className="text-xs font-bold uppercase tracking-wider text-[#475569]">
                Recent Initial Prediction vs Actual Wait (Completed Tokens)
              </div>
              <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {data.accuracy.recent_comparisons.slice(0, 4).map((item) => (
                  <div
                    key={item.token_number}
                    className="rounded-lg border border-[#E2E8F0] bg-white p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between font-bold text-[#0F172A]">
                      <span className="tabular-nums">{item.token_number}</span>
                      <span className="text-[#1D4ED8] tabular-nums">
                        err {item.abs_error_minutes}m
                      </span>
                    </div>
                    <div className="mt-1 text-[#475569] tabular-nums">
                      Pred: {item.predicted_wait_minutes}m · Act: {item.actual_wait_minutes}m
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="flex items-start gap-1.5 text-[11px] text-[#475569]">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
            <span>{data.accuracy.method_note}</span>
          </p>
        </div>
      )}
    </section>
  );
}
