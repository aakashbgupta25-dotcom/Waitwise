import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ChartConfiguration } from 'chart.js';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  PauseCircle,
  PlayCircle,
  Search,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { api, usePolling } from '../api/client';
import { AdminLayout } from '../components/AdminLayout';
import { AdminAdAnalytics } from '../components/AdminAdAnalytics';
import { AdminNotificationAnalytics } from '../components/AdminNotificationAnalytics';
import { AdminPredictionOverview } from '../components/AdminPredictionOverview';
import { ChartCanvas } from '../components/ChartCanvas';
import { CrowdBadge } from '../components/CrowdBadge';
import { OfflineBanner } from '../components/OfflineBanner';
import { QueueHeatmap } from '../components/QueueHeatmap';
import { CounterStatusChip, TokenStatusChip } from '../components/StatusChip';
import type { ToastMessage } from '../components/Toast';
import { STRINGS } from '../i18n/en';
import type { CounterDetail, DashboardData, NotificationAnalytics, TokenBrief } from '../types';

export function AdminDashboardPage({
  onToast,
}: {
  onToast: (msg: string, tone?: ToastMessage['tone']) => void;
}) {
  const [resetting, setResetting] = useState(false);
  const [togglingCounterId, setTogglingCounterId] = useState<number | null>(null);
  const [tokenQuery, setTokenQuery] = useState('');
  const [heatmapTick, setHeatmapTick] = useState(0);

  const fetchDashboard = useCallback(() => api.getDashboard(), []);
  const { data, loading, offline, lastUpdated, refresh } = usePolling<DashboardData>(
    fetchDashboard,
    3000
  );

  const fetchNotifAnalytics = useCallback(() => api.getNotificationAnalytics(), []);
  const {
    data: notifAnalytics,
    loading: notifLoading,
    error: notifError,
  } = usePolling<NotificationAnalytics>(fetchNotifAnalytics, 5000);

  const handleResetDemo = async () => {
    setResetting(true);
    try {
      await api.resetDemo();
      onToast('Demo branch data reset', 'success');
      await refresh();
      setHeatmapTick((n) => n + 1);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Reset failed', 'error');
    } finally {
      setResetting(false);
    }
  };

  const handleToggleCounter = async (ctr: CounterDetail) => {
    const nextStatus = ctr.status === 'open' ? 'paused' : 'open';
    setTogglingCounterId(ctr.id);
    try {
      await api.patchCounter(ctr.id, { status: nextStatus });
      onToast(
        nextStatus === 'paused'
          ? `${ctr.name} paused — waiting tokens reassigned`
          : `${ctr.name} opened`,
        'info'
      );
      await refresh();
      setHeatmapTick((n) => n + 1);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to update counter', 'error');
    } finally {
      setTogglingCounterId(null);
    }
  };

  const chartConfig = useMemo<ChartConfiguration | null>(() => {
    if (!data) return null;
    return {
      type: 'line',
      data: {
        labels: data.queue_series.map((p) => p.label),
        datasets: [
          {
            label: 'People waiting',
            data: data.queue_series.map((p) => p.queue_length),
            borderColor: '#1D4ED8',
            backgroundColor: 'rgba(29, 78, 216, 0.12)',
            fill: true,
            tension: 0.35,
            pointRadius: 3,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          y: { beginAtZero: true, ticks: { precision: 0 } },
        },
      },
    };
  }, [data]);

  const activeTokensList = useMemo<TokenBrief[]>(() => {
    if (!data) return [];
    const list: TokenBrief[] = [];
    for (const c of data.counters) {
      if (c.current_token) list.push(c.current_token);
      for (const w of c.waiting_tokens) list.push(w);
    }
    return list;
  }, [data]);

  const matchedTokens = useMemo(() => {
    const q = tokenQuery.trim().toLowerCase();
    if (!q) return [];
    return activeTokensList
      .filter(
        (t) =>
          t.number.toLowerCase().includes(q) ||
          t.service_name.toLowerCase().includes(q) ||
          (t.counter_name ?? '').toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [activeTokensList, tokenQuery]);

  const serviceBreakdown = useMemo(() => {
    if (!data) return [];
    const map = new Map<string, { code: string; name: string; waiting: number; active: number }>();
    for (const c of data.counters) {
      for (const s of c.services) {
        if (!map.has(s.code)) {
          map.set(s.code, { code: s.code, name: s.name, waiting: 0, active: 0 });
        }
      }
      if (c.current_token) {
        const entry = map.get(c.current_token.service_code) ?? {
          code: c.current_token.service_code,
          name: c.current_token.service_name,
          waiting: 0,
          active: 0,
        };
        entry.active += 1;
        map.set(entry.code, entry);
      }
      for (const w of c.waiting_tokens) {
        const entry = map.get(w.service_code) ?? {
          code: w.service_code,
          name: w.service_name,
          waiting: 0,
          active: 0,
        };
        entry.waiting += 1;
        map.set(entry.code, entry);
      }
    }
    return Array.from(map.values());
  }, [data]);

  return (
    <AdminLayout onResetDemo={handleResetDemo} resetting={resetting}>
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[28px] font-bold text-[#0F172A]">{STRINGS.admin.liveDashboard}</h1>
            <p className="text-sm text-[#475569]">
              Real-time counter load, wait estimates, and active alerts
            </p>
          </div>
          {data && (
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-[#475569]">Branch crowd:</span>
              <CrowdBadge level={data.crowd_level} />
            </div>
          )}
        </div>

        <OfflineBanner offline={offline} lastUpdated={lastUpdated} />

        {loading && !data ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-xl border border-[#E2E8F0] bg-white" />
            ))}
          </div>
        ) : (
          data && (
            <>
              {/* 4 Stat Tiles (2x2 on mobile, 4-col on desktop) */}
              <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
                <StatTile
                  label={STRINGS.admin.waiting}
                  value={String(data.waiting_total)}
                  sub={`${data.serving_total} serving · ${data.called_total} called`}
                />
                <StatTile
                  label={STRINGS.admin.avgWait}
                  value={`${data.avg_wait_minutes} min`}
                  sub={
                    data.avg_wait_delta === 0
                      ? 'Steady vs last hour'
                      : `${data.avg_wait_delta > 0 ? '+' : ''}${data.avg_wait_delta} min vs last hour`
                  }
                  delta={data.avg_wait_delta}
                />
                <StatTile
                  label={STRINGS.admin.maxWait}
                  value={`${data.max_wait_minutes} min`}
                  sub={data.max_wait_minutes > 30 ? 'Escalation rule active' : 'Within 30 min target'}
                  highlightDanger={data.max_wait_minutes > 30}
                />
                <StatTile
                  label={STRINGS.admin.served}
                  value={String(data.served_today)}
                  sub={`${data.served_last_hour} in the last hour`}
                />
              </div>

              {/* Live Queue Heatmap */}
              <QueueHeatmap refreshTrigger={heatmapTick} />

              {/* Smart Wait Time Prediction Overview */}
              <AdminPredictionOverview refreshTrigger={heatmapTick} />

              {/* Token Quick Lookup & Service Breakdown */}
              <div className="grid gap-4 lg:grid-cols-12">
                <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow sm:p-5 lg:col-span-5">
                  <h2 className="text-sm font-semibold text-[#0F172A]">Quick Token Lookup</h2>
                  <div className="relative mt-2.5">
                    <Search
                      className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#475569]"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={tokenQuery}
                      onChange={(e) => setTokenQuery(e.target.value)}
                      placeholder="Search token (e.g. D-005, C1, Deposit)"
                      className="min-h-[44px] w-full rounded-lg border border-[#E2E8F0] pr-3 pl-9 text-sm focus:border-[#1D4ED8] focus:outline-none"
                    />
                  </div>
                  {tokenQuery.trim() && (
                    <div className="mt-3 space-y-2">
                      {matchedTokens.length === 0 ? (
                        <p className="text-xs text-[#475569]">No active token matches "{tokenQuery}".</p>
                      ) : (
                        matchedTokens.map((tok) => (
                          <Link
                            key={tok.id}
                            to={`/token/${tok.id}`}
                            className="flex items-center justify-between rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs hover:border-[#1D4ED8]"
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-bold tabular-nums text-[#0F172A]">
                                {tok.number}
                              </span>
                              <span className="text-[#475569]">
                                {tok.service_name} · {tok.counter_name ?? 'Unassigned'}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <TokenStatusChip status={tok.status} />
                              <ExternalLink className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                            </div>
                          </Link>
                        ))
                      )}
                    </div>
                  )}
                </section>

                <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow sm:p-5 lg:col-span-7">
                  <h2 className="text-sm font-semibold text-[#0F172A]">Service Load Breakdown</h2>
                  <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {serviceBreakdown.map((sb) => (
                      <div
                        key={sb.code}
                        className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-[#1D4ED8]">{sb.code}</span>
                          <span className="text-xs font-semibold tabular-nums text-[#0F172A]">
                            {sb.waiting} waiting
                          </span>
                        </div>
                        <div className="mt-1 truncate text-xs font-medium text-[#0F172A]">
                          {sb.name}
                        </div>
                        <div className="mt-0.5 text-[11px] tabular-nums text-[#475569]">
                          {sb.active} serving
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </div>

              {/* Counter Cards */}
              <section>
                <h2 className="mb-3 text-base font-semibold text-[#0F172A]">Counters</h2>
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  {data.counters.map((ctr) => (
                    <div
                      key={ctr.id}
                      className="flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-lg font-bold text-[#0F172A]">{ctr.name}</span>
                          <CounterStatusChip status={ctr.status} />
                        </div>

                        <div className="mt-2 flex flex-wrap gap-1">
                          {ctr.services.map((s) => (
                            <span
                              key={s.id}
                              className="rounded bg-[#F8FAFC] px-2 py-0.5 text-xs font-medium text-[#475569] border border-[#E2E8F0]"
                            >
                              {s.name}
                            </span>
                          ))}
                        </div>

                        <div className="mt-4 rounded-lg bg-[#F8FAFC] p-3">
                          <div className="flex items-center justify-between text-xs text-[#475569]">
                            <span>Current token</span>
                            <span className="font-bold tabular-nums text-[#0F172A]">
                              {ctr.current_token ? ctr.current_token.number : 'Idle'}
                            </span>
                          </div>
                          <div className="mt-1.5 flex items-center justify-between text-xs text-[#475569]">
                            <span>Queue length</span>
                            <span className="font-bold tabular-nums text-[#0F172A]">
                              {ctr.queue_length} waiting
                            </span>
                          </div>
                          <div className="mt-1.5 flex items-center justify-between text-xs text-[#475569]">
                            <span>Est. wait</span>
                            <span className="font-bold tabular-nums text-[#1D4ED8]">
                              ~{Math.round(ctr.estimated_wait_minutes)} min
                            </span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={togglingCounterId === ctr.id}
                        onClick={() => handleToggleCounter(ctr)}
                        className="mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
                      >
                        {ctr.status === 'open' ? (
                          <>
                            <PauseCircle className="h-3.5 w-3.5 text-[#B45309]" aria-hidden="true" />
                            Pause counter
                          </>
                        ) : (
                          <>
                            <PlayCircle className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                            Open counter
                          </>
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              </section>

              {/* Queue chart + Alerts */}
              <div className="grid gap-6 lg:grid-cols-12">
                <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 card-shadow lg:col-span-7">
                  <h2 className="mb-4 text-base font-semibold text-[#0F172A]">
                    {STRINGS.admin.queueLengthChart}
                  </h2>
                  {chartConfig && <ChartCanvas config={chartConfig} heightClass="h-64" />}
                </section>

                <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 card-shadow lg:col-span-5">
                  <h2 className="mb-3 text-base font-semibold text-[#0F172A]">
                    {STRINGS.admin.alerts}
                  </h2>
                  {data.alerts.length === 0 ? (
                    <div className="flex items-center gap-2.5 rounded-lg bg-[#DCFCE7]/50 p-4 text-sm text-[#15803D]">
                      <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                      <span>{STRINGS.admin.noAlerts}</span>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {data.alerts.map((alert) => (
                        <div
                          key={alert.id}
                          className={`flex items-start gap-2.5 rounded-lg border p-3.5 ${
                            alert.severity === 'danger'
                              ? 'border-[#B91C1C]/30 bg-[#FEE2E2]/40 text-[#B91C1C]'
                              : 'border-[#B45309]/30 bg-[#FEF3C7]/60 text-[#B45309]'
                          }`}
                        >
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          <div>
                            <div className="text-sm font-semibold text-[#0F172A]">{alert.title}</div>
                            <p className="text-xs text-[#475569]">{alert.description}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Recent activity feed */}
                  <h3 className="mt-5 mb-2 text-xs font-bold uppercase tracking-wider text-[#475569]">
                    Recent Activity
                  </h3>
                  <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
                    {data.recent_events.slice(0, 6).map((ev) => (
                      <div
                        key={ev.id}
                        className="flex items-start justify-between gap-2 text-xs border-b border-[#E2E8F0] pb-1.5 last:border-b-0"
                      >
                        <div>
                          <span className="font-bold tabular-nums text-[#0F172A]">
                            {ev.token_number}
                          </span>{' '}
                          <span className="text-[#475569]">{ev.reason ?? ev.type}</span>
                        </div>
                        <span className="shrink-0 tabular-nums text-[#475569]">
                          <Clock className="mr-1 inline h-3 w-3" aria-hidden="true" />
                          {new Date(ev.created_at + 'Z').toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              </div>

              <AdminNotificationAnalytics
                analytics={notifAnalytics}
                loading={notifLoading}
                error={notifError}
              />

              <AdminAdAnalytics />
            </>
          )
        )}
      </div>
    </AdminLayout>
  );
}

function StatTile({
  label,
  value,
  sub,
  delta,
  highlightDanger = false,
}: {
  label: string;
  value: string;
  sub: string;
  delta?: number;
  highlightDanger?: boolean;
}) {
  return (
    <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 card-shadow">
      <div className="text-xs font-semibold uppercase tracking-wider text-[#475569]">{label}</div>
      <div
        className={`mt-2 text-3xl font-extrabold tabular-nums ${
          highlightDanger ? 'text-[#B91C1C]' : 'text-[#0F172A]'
        }`}
      >
        {value}
      </div>
      <div className="mt-1.5 flex items-center gap-1 text-xs text-[#475569]">
        {delta !== undefined && delta > 0 && (
          <TrendingUp className="h-3.5 w-3.5 text-[#B45309]" aria-hidden="true" />
        )}
        {delta !== undefined && delta < 0 && (
          <TrendingDown className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
        )}
        <span>{sub}</span>
      </div>
    </div>
  );
}
