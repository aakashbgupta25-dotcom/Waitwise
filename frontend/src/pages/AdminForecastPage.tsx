import { useCallback, useMemo } from 'react';
import type { ChartConfiguration } from 'chart.js';
import { Info, Lightbulb } from 'lucide-react';
import { api, usePolling } from '../api/client';
import { AdminLayout } from '../components/AdminLayout';
import { ChartCanvas } from '../components/ChartCanvas';
import { CrowdBadge } from '../components/CrowdBadge';
import { OfflineBanner } from '../components/OfflineBanner';
import { STRINGS } from '../i18n/en';
import type { ForecastData } from '../types';

export function AdminForecastPage() {
  const fetchForecast = useCallback(() => api.getForecast(), []);
  const { data, loading, offline, lastUpdated } = usePolling<ForecastData>(fetchForecast, 10000);

  const barConfig = useMemo<ChartConfiguration | null>(() => {
    if (!data) return null;
    const colors = data.next_4_hours.map((h) =>
      h.crowd_level === 'High'
        ? '#B91C1C'
        : h.crowd_level === 'Medium'
          ? '#B45309'
          : '#15803D'
    );
    return {
      type: 'bar',
      data: {
        labels: data.next_4_hours.map((h) => h.hour_label),
        datasets: [
          {
            label: 'Expected arrivals',
            data: data.next_4_hours.map((h) => h.expected_arrivals),
            backgroundColor: colors,
            borderRadius: 8,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: { legend: { display: false } },
        scales: {
          y: { beginAtZero: true, ticks: { precision: 0 } },
        },
      },
    };
  }, [data?.next_4_hours]);

  const lineConfig = useMemo<ChartConfiguration | null>(() => {
    if (!data) return null;
    return {
      type: 'line',
      data: {
        labels: data.today_vs_average.map((p) => p.hour_label),
        datasets: [
          {
            label: "Today's actual arrivals",
            data: data.today_vs_average.map((p) => p.today_actual),
            borderColor: '#1D4ED8',
            backgroundColor: 'rgba(29, 78, 216, 0.12)',
            tension: 0.35,
            spanGaps: false,
            pointRadius: 4,
          },
          {
            label: 'Usual weekday average',
            data: data.today_vs_average.map((p) => p.historical_avg),
            borderColor: '#94A3B8',
            borderDash: [6, 4],
            tension: 0.35,
            pointRadius: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        scales: {
          y: { beginAtZero: true },
        },
      },
    };
  }, [data?.today_vs_average]);

  return (
    <AdminLayout>
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[28px] font-bold text-[#0F172A]">{STRINGS.admin.crowdForecast}</h1>
            <p className="text-sm text-[#475569]">{STRINGS.admin.forecastSubtitle}</p>
          </div>
          {data && <CrowdBadge level={data.current_crowd_level} />}
        </div>

        <OfflineBanner offline={offline} lastUpdated={lastUpdated} />

        {/* Simulated data disclosure */}
        <div className="flex items-center gap-2.5 rounded-xl border border-[#E2E8F0] bg-white px-4 py-3 text-sm text-[#475569] card-shadow">
          <Info className="h-4 w-4 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
          <span>
            <strong className="text-[#0F172A]">{STRINGS.admin.forecastSimulatedBanner}.</strong>{' '}
            {data?.disclaimer ?? 'Uses historical weekday and hourly arrival baselines adjusted by today’s pace.'}
          </span>
        </div>

        {loading && !data ? (
          <div className="h-72 animate-pulse rounded-xl border border-[#E2E8F0] bg-white" />
        ) : (
          data && (
            <>
              {/* Staffing Suggestion Card */}
              <div className="flex items-start gap-3 rounded-xl border border-[#1D4ED8]/30 bg-[#DBEAFE] p-5 text-[#0F172A]">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#1D4ED8] text-white">
                  <Lightbulb className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-[#1D4ED8]">
                    Staffing Suggestion
                  </div>
                  <p className="mt-1 text-base font-semibold text-[#0F172A]">{data.suggestion}</p>
                  <p className="mt-1 text-xs text-[#475569] tabular-nums">
                    Today’s arrival pace ratio: <strong>{data.today_ratio}×</strong> vs usual weekday
                  </p>
                </div>
              </div>

              {/* Next 4 Hours Summary Cards */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {data.next_4_hours.map((h) => (
                  <div
                    key={h.hour_label}
                    className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-[#0F172A]">{h.hour_label}</span>
                      <CrowdBadge level={h.crowd_level} />
                    </div>
                    <div className="mt-3 text-3xl font-extrabold tabular-nums text-[#0F172A]">
                      ~{h.expected_arrivals}
                    </div>
                    <div className="mt-1 text-xs text-[#475569] tabular-nums">
                      Expected arrivals (avg {h.historical_avg})
                    </div>
                  </div>
                ))}
              </div>

              {/* Charts */}
              <div className="grid gap-6 lg:grid-cols-2">
                <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 card-shadow">
                  <h2 className="mb-4 text-base font-semibold text-[#0F172A]">
                    Expected arrivals — next 4 hours
                  </h2>
                  {barConfig && <ChartCanvas config={barConfig} heightClass="h-64" />}
                </section>

                <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 card-shadow">
                  <h2 className="mb-4 text-base font-semibold text-[#0F172A]">
                    Today’s actual vs usual average
                  </h2>
                  {lineConfig && <ChartCanvas config={lineConfig} heightClass="h-64" />}
                </section>
              </div>
            </>
          )
        )}
      </div>
    </AdminLayout>
  );
}
