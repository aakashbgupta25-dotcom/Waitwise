import { useEffect, useMemo, useState } from 'react';
import type { ChartConfiguration } from 'chart.js';
import { FlaskConical, Loader2, Play } from 'lucide-react';
import { api } from '../api/client';
import { AdminLayout } from '../components/AdminLayout';
import { ChartCanvas } from '../components/ChartCanvas';
import type { ToastMessage } from '../components/Toast';
import { STRINGS } from '../i18n/en';
import type { SimulationResult } from '../types';

export function AdminSimulationPage({
  onToast,
}: {
  onToast: (msg: string, tone?: ToastMessage['tone']) => void;
}) {
  const [numCustomers, setNumCustomers] = useState(120);
  const [arrivalPattern, setArrivalPattern] = useState('morning_rush');
  const [seed, setSeed] = useState(42);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<SimulationResult | null>(null);

  const runSim = async (n = numCustomers, pattern = arrivalPattern, s = seed) => {
    setRunning(true);
    try {
      const res = await api.runSimulation({
        num_customers: n,
        arrival_pattern: pattern,
        seed: s,
      });
      setResult(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Simulation failed', 'error');
    } finally {
      setRunning(false);
    }
  };

  useEffect(() => {
    void runSim(120, 'morning_rush', 42);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chartConfig = useMemo<ChartConfiguration | null>(() => {
    if (!result) return null;
    const s = result.queue_length_over_time;
    return {
      type: 'line',
      data: {
        labels: s.labels,
        datasets: [
          {
            label: 'Shortest Visible Queue',
            data: s.shortest_queue,
            borderColor: '#B45309',
            backgroundColor: 'rgba(180, 83, 9, 0.08)',
            tension: 0.3,
            pointRadius: 2,
          },
          {
            label: 'Shared FCFS Queue',
            data: s.shared_fcfs,
            borderColor: '#475569',
            borderDash: [5, 4],
            tension: 0.3,
            pointRadius: 2,
          },
          {
            label: 'CrowdGuard AI',
            data: s.crowdguard,
            borderColor: '#1D4ED8',
            backgroundColor: 'rgba(29, 78, 216, 0.14)',
            borderWidth: 3,
            tension: 0.3,
            pointRadius: 3,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { beginAtZero: true, ticks: { precision: 0 } },
        },
      },
    };
  }, [result]);

  return (
    <AdminLayout>
      <div className="mx-auto max-w-6xl space-y-6">
        <div>
          <h1 className="text-[28px] font-bold text-[#0F172A]">{STRINGS.admin.simulationTitle}</h1>
          <p className="text-sm text-[#475569]">{STRINGS.admin.simulationSubtitle}</p>
        </div>

        {/* Controls */}
        <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 card-shadow">
          <div className="grid gap-4 sm:grid-cols-4 sm:items-end">
            <div>
              <label className="block text-xs font-semibold text-[#475569]">
                Number of customers
              </label>
              <input
                type="number"
                min={20}
                max={500}
                value={numCustomers}
                onChange={(e) => setNumCustomers(Math.max(20, Math.min(500, Number(e.target.value))))}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#E2E8F0] px-3 text-sm font-medium tabular-nums focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#475569]">
                Arrival pattern
              </label>
              <select
                value={arrivalPattern}
                onChange={(e) => setArrivalPattern(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#E2E8F0] px-3 text-sm font-medium focus:border-[#1D4ED8] focus:outline-none"
              >
                <option value="steady">Steady arrivals</option>
                <option value="morning_rush">Morning rush</option>
                <option value="lunch_spike">Lunch spike</option>
                <option value="two_peaks">Two peaks</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#475569]">Random seed</label>
              <input
                type="number"
                min={0}
                max={999999}
                value={seed}
                onChange={(e) => setSeed(Math.max(0, Number(e.target.value)))}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#E2E8F0] px-3 text-sm font-medium tabular-nums focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>

            <button
              type="button"
              disabled={running}
              onClick={() => runSim()}
              className="flex h-11 items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-5 text-sm font-semibold text-white hover:bg-[#1E40AF] disabled:bg-[#94A3B8]"
            >
              {running ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4" aria-hidden="true" />
              )}
              Run simulation
            </button>
          </div>
        </section>

        {result && (
          <>
            {/* Summary banner */}
            <div className="flex items-start gap-3 rounded-xl border border-[#1D4ED8]/30 bg-[#DBEAFE] p-4 text-sm text-[#0F172A]">
              <FlaskConical className="mt-0.5 h-5 w-5 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
              <p className="font-medium">{result.summary}</p>
            </div>

            {/* Mobile Comparison Cards */}
            <section className="space-y-3 sm:hidden">
              {result.metrics.map((m) => (
                <div
                  key={m.policy_key}
                  className={`rounded-xl border p-4 card-shadow ${
                    m.policy_key === 'crowdguard'
                      ? 'border-[#1D4ED8] bg-[#DBEAFE]/30'
                      : 'border-[#E2E8F0] bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <h2
                      className={`text-base font-bold ${
                        m.policy_key === 'crowdguard' ? 'text-[#1D4ED8]' : 'text-[#0F172A]'
                      }`}
                    >
                      {m.policy_name}
                    </h2>
                    <span className="text-xs font-semibold text-[#15803D]">
                      {m.incompatible_assignments} incompatible
                    </span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg bg-white p-2.5 border border-[#E2E8F0]">
                      <div className="text-[#475569]">Avg wait</div>
                      <div className="mt-0.5 text-base font-bold tabular-nums text-[#0F172A]">
                        {m.avg_wait_minutes} min
                      </div>
                    </div>
                    <div className="rounded-lg bg-white p-2.5 border border-[#E2E8F0]">
                      <div className="text-[#475569]">Max wait</div>
                      <div className="mt-0.5 text-base font-bold tabular-nums text-[#0F172A]">
                        {m.max_wait_minutes} min
                      </div>
                    </div>
                    <div className="rounded-lg bg-white p-2.5 border border-[#E2E8F0]">
                      <div className="text-[#475569]">Within 15 min</div>
                      <div className="mt-0.5 text-sm font-bold tabular-nums text-[#0F172A]">
                        {m.pct_within_15_min}%
                      </div>
                    </div>
                    <div className="rounded-lg bg-white p-2.5 border border-[#E2E8F0]">
                      <div className="text-[#475569]">Utilisation</div>
                      <div className="mt-0.5 text-sm font-bold tabular-nums text-[#0F172A]">
                        {m.counter_utilisation_pct}%
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </section>

            {/* Desktop 3-Column Comparison Table */}
            <section className="hidden overflow-hidden rounded-xl border border-[#E2E8F0] bg-white card-shadow sm:block">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold uppercase tracking-wider text-[#475569]">
                    <tr>
                      <th className="px-5 py-3.5">Metric</th>
                      {result.metrics.map((m) => (
                        <th
                          key={m.policy_key}
                          className={`px-5 py-3.5 ${
                            m.policy_key === 'crowdguard' ? 'bg-[#DBEAFE]/50 text-[#1D4ED8]' : ''
                          }`}
                        >
                          {m.policy_name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    <tr>
                      <td className="px-5 py-3.5 font-medium text-[#0F172A]">Average wait</td>
                      {result.metrics.map((m) => (
                        <td
                          key={m.policy_key}
                          className={`px-5 py-3.5 font-bold tabular-nums ${
                            m.policy_key === 'crowdguard' ? 'bg-[#DBEAFE]/25 text-[#1D4ED8]' : ''
                          }`}
                        >
                          {m.avg_wait_minutes} min
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="px-5 py-3.5 font-medium text-[#0F172A]">Maximum wait</td>
                      {result.metrics.map((m) => (
                        <td
                          key={m.policy_key}
                          className={`px-5 py-3.5 tabular-nums ${
                            m.policy_key === 'crowdguard' ? 'bg-[#DBEAFE]/25 font-semibold' : ''
                          }`}
                        >
                          {m.max_wait_minutes} min
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="px-5 py-3.5 font-medium text-[#0F172A]">Served within 15 min</td>
                      {result.metrics.map((m) => (
                        <td
                          key={m.policy_key}
                          className={`px-5 py-3.5 tabular-nums ${
                            m.policy_key === 'crowdguard' ? 'bg-[#DBEAFE]/25 font-semibold' : ''
                          }`}
                        >
                          {m.pct_within_15_min}%
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="px-5 py-3.5 font-medium text-[#0F172A]">Counter utilisation</td>
                      {result.metrics.map((m) => (
                        <td
                          key={m.policy_key}
                          className={`px-5 py-3.5 tabular-nums ${
                            m.policy_key === 'crowdguard' ? 'bg-[#DBEAFE]/25 font-semibold' : ''
                          }`}
                        >
                          {m.counter_utilisation_pct}%
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="px-5 py-3.5 font-medium text-[#0F172A]">
                        Incompatible assignments
                      </td>
                      {result.metrics.map((m) => (
                        <td
                          key={m.policy_key}
                          className={`px-5 py-3.5 tabular-nums ${
                            m.policy_key === 'crowdguard'
                              ? 'bg-[#DBEAFE]/25 font-bold text-[#15803D]'
                              : ''
                          }`}
                        >
                          {m.incompatible_assignments}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            {/* Queue length over time chart */}
            <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 card-shadow">
              <h2 className="mb-4 text-base font-semibold text-[#0F172A]">
                Queue length over time (4-hour simulation)
              </h2>
              {chartConfig && <ChartCanvas config={chartConfig} heightClass="h-72" />}
            </section>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
