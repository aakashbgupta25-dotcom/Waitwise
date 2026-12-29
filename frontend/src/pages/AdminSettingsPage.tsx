import { useCallback, useEffect, useState } from 'react';
import { Clock, Edit3, Plus, X } from 'lucide-react';
import { api } from '../api/client';
import { AdminLayout } from '../components/AdminLayout';
import { CounterStatusChip } from '../components/StatusChip';
import type { ToastMessage } from '../components/Toast';
import { STRINGS } from '../i18n/en';
import type { CounterDetail, CounterStatus, NoShowSettings, ServiceItem } from '../types';

export function AdminSettingsPage({
  onToast,
}: {
  onToast: (msg: string, tone?: ToastMessage['tone']) => void;
}) {
  const [counters, setCounters] = useState<CounterDetail[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Side panel state for editing counter or service
  const [editingCounter, setEditingCounter] = useState<CounterDetail | null>(null);
  const [creatingCounter, setCreatingCounter] = useState(false);
  const [ctrName, setCtrName] = useState('');
  const [ctrStatus, setCtrStatus] = useState<CounterStatus>('open');
  const [ctrSpeed, setCtrSpeed] = useState(1.0);
  const [ctrServiceIds, setCtrServiceIds] = useState<number[]>([]);

  const [editingService, setEditingService] = useState<ServiceItem | null>(null);
  const [creatingService, setCreatingService] = useState(false);
  const [svcCode, setSvcCode] = useState('');
  const [svcName, setSvcName] = useState('');
  const [svcMins, setSvcMins] = useState(5);

  const [noShowSettings, setNoShowSettings] = useState<NoShowSettings>({
    grace_period_seconds: 90,
    min_seconds: 15,
    max_seconds: 600,
  });
  const [graceDraft, setGraceDraft] = useState(90);
  const [savingGrace, setSavingGrace] = useState(false);

  const [saving, setSaving] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cList, sList, ns] = await Promise.all([
        api.getCounters(),
        api.getServices(),
        api.getNoShowSettings(),
      ]);
      setCounters(cList);
      setServices(sList);
      setNoShowSettings(ns);
      setGraceDraft(ns.grace_period_seconds);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load settings', 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  const saveGracePeriod = async () => {
    if (graceDraft < noShowSettings.min_seconds || graceDraft > noShowSettings.max_seconds) {
      onToast(
        `Grace period must be between ${noShowSettings.min_seconds} and ${noShowSettings.max_seconds} seconds`,
        'error'
      );
      return;
    }
    setSavingGrace(true);
    try {
      const updated = await api.updateNoShowSettings(graceDraft);
      setNoShowSettings(updated);
      setGraceDraft(updated.grace_period_seconds);
      onToast(`No-show grace period set to ${updated.grace_period_seconds}s`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to save grace period', 'error');
    } finally {
      setSavingGrace(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openCounterEditor = (c: CounterDetail) => {
    setEditingService(null);
    setCreatingService(false);
    setCreatingCounter(false);
    setEditingCounter(c);
    setCtrName(c.name);
    setCtrStatus(c.status);
    setCtrSpeed(c.speed_factor);
    setCtrServiceIds(c.services.map((s) => s.id));
  };

  const openCounterCreator = () => {
    setEditingService(null);
    setCreatingService(false);
    setEditingCounter(null);
    setCreatingCounter(true);
    setCtrName(`C${counters.length + 1}`);
    setCtrStatus('open');
    setCtrSpeed(1.0);
    setCtrServiceIds(services.slice(0, 1).map((s) => s.id));
  };

  const openServiceEditor = (s: ServiceItem) => {
    setEditingCounter(null);
    setCreatingCounter(false);
    setCreatingService(false);
    setEditingService(s);
    setSvcCode(s.code);
    setSvcName(s.name);
    setSvcMins(s.default_minutes);
  };

  const openServiceCreator = () => {
    setEditingCounter(null);
    setCreatingCounter(false);
    setEditingService(null);
    setCreatingService(true);
    setSvcCode('');
    setSvcName('');
    setSvcMins(5);
  };

  const toggleServiceId = (sid: number) => {
    setCtrServiceIds((prev) =>
      prev.includes(sid) ? prev.filter((id) => id !== sid) : [...prev, sid]
    );
  };

  const saveCounter = async () => {
    setSaving(true);
    try {
      if (creatingCounter) {
        await api.createCounter({
          name: ctrName.trim(),
          status: ctrStatus,
          speed_factor: ctrSpeed,
          service_ids: ctrServiceIds,
        });
        onToast(`Created counter ${ctrName}`, 'success');
      } else if (editingCounter) {
        await api.patchCounter(editingCounter.id, {
          name: ctrName.trim(),
          status: ctrStatus,
          speed_factor: ctrSpeed,
          service_ids: ctrServiceIds,
        });
        onToast(`Updated counter ${ctrName}`, 'success');
      }
      setEditingCounter(null);
      setCreatingCounter(false);
      await loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to save counter', 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveService = async () => {
    setSaving(true);
    try {
      if (creatingService) {
        await api.createService({
          code: svcCode.trim().toUpperCase(),
          name: svcName.trim(),
          default_minutes: svcMins,
        });
        onToast(`Created service ${svcName}`, 'success');
      } else if (editingService) {
        await api.updateService(editingService.id, {
          code: svcCode.trim().toUpperCase(),
          name: svcName.trim(),
          default_minutes: svcMins,
        });
        onToast(`Updated service ${svcName}`, 'success');
      }
      setEditingService(null);
      setCreatingService(false);
      await loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to save service', 'error');
    } finally {
      setSaving(false);
    }
  };

  const panelOpen = Boolean(editingCounter || creatingCounter || editingService || creatingService);

  return (
    <AdminLayout>
      <div className="mx-auto max-w-6xl space-y-6">
        <div>
          <h1 className="text-[28px] font-bold text-[#0F172A]">{STRINGS.admin.settings}</h1>
          <p className="text-sm text-[#475569]">
            Configure counter eligibility, speed factors, and service durations.
          </p>
        </div>

        {loading ? (
          <div className="h-64 animate-pulse rounded-xl border border-[#E2E8F0] bg-white" />
        ) : (
          <div className="grid gap-6 lg:grid-cols-12">
            <div className={`space-y-6 ${panelOpen ? 'lg:col-span-8' : 'lg:col-span-12'}`}>
              {/* Counters Table */}
              <section className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white card-shadow">
                <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-4">
                  <h2 className="text-base font-semibold text-[#0F172A]">Counters</h2>
                  <button
                    type="button"
                    onClick={openCounterCreator}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 text-xs font-semibold text-white hover:bg-[#1E40AF]"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Add counter
                  </button>
                </div>
                <div className="divide-y divide-[#E2E8F0] sm:hidden">
                  {counters.map((c) => (
                    <div key={c.id} className="space-y-2 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-base font-bold text-[#0F172A]">{c.name}</span>
                          <CounterStatusChip status={c.status} />
                        </div>
                        <button
                          type="button"
                          onClick={() => openCounterEditor(c)}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[#E2E8F0] px-3 text-xs font-semibold text-[#0F172A]"
                        >
                          <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                          Edit
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {c.services.map((s) => (
                          <span
                            key={s.id}
                            className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-xs text-[#475569]"
                          >
                            {s.name}
                          </span>
                        ))}
                      </div>
                      <div className="text-xs tabular-nums text-[#475569]">
                        Speed factor: <strong>{c.speed_factor}×</strong>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="hidden overflow-x-auto sm:block">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold uppercase tracking-wider text-[#475569]">
                      <tr>
                        <th className="px-5 py-3">Counter</th>
                        <th className="px-5 py-3">Status</th>
                        <th className="px-5 py-3">Eligible services</th>
                        <th className="px-5 py-3">Speed</th>
                        <th className="px-5 py-3 text-right">Edit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {counters.map((c) => (
                        <tr key={c.id} className="hover:bg-[#F8FAFC]">
                          <td className="px-5 py-3.5 font-bold text-[#0F172A]">{c.name}</td>
                          <td className="px-5 py-3.5">
                            <CounterStatusChip status={c.status} />
                          </td>
                          <td className="px-5 py-3.5">
                            <div className="flex flex-wrap gap-1">
                              {c.services.map((s) => (
                                <span
                                  key={s.id}
                                  className="rounded bg-[#F8FAFC] px-2 py-0.5 text-xs font-medium text-[#475569] border border-[#E2E8F0]"
                                >
                                  {s.name}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="px-5 py-3.5 tabular-nums">{c.speed_factor}×</td>
                          <td className="px-5 py-3.5 text-right">
                            <button
                              type="button"
                              onClick={() => openCounterEditor(c)}
                              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#E2E8F0] px-3 text-xs font-semibold text-[#0F172A] hover:border-[#1D4ED8] hover:text-[#1D4ED8]"
                            >
                              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                              Edit
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Services Table */}
              <section className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white card-shadow">
                <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-4">
                  <h2 className="text-base font-semibold text-[#0F172A]">Services</h2>
                  <button
                    type="button"
                    onClick={openServiceCreator}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3.5 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE]/40"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Add service
                  </button>
                </div>
                <div className="divide-y divide-[#E2E8F0] sm:hidden">
                  {services.map((s) => (
                    <div key={s.id} className="flex items-center justify-between gap-3 p-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold tabular-nums text-[#1D4ED8]">{s.code}</span>
                          <span className="font-semibold text-[#0F172A]">{s.name}</span>
                        </div>
                        <div className="mt-0.5 text-xs tabular-nums text-[#475569]">
                          Default {s.default_minutes} min
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openServiceEditor(s)}
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[#E2E8F0] px-3 text-xs font-semibold text-[#0F172A]"
                      >
                        <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        Edit
                      </button>
                    </div>
                  ))}
                </div>
                <div className="hidden overflow-x-auto sm:block">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold uppercase tracking-wider text-[#475569]">
                      <tr>
                        <th className="px-5 py-3">Code</th>
                        <th className="px-5 py-3">Service name</th>
                        <th className="px-5 py-3">Default time</th>
                        <th className="px-5 py-3 text-right">Edit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {services.map((s) => (
                        <tr key={s.id} className="hover:bg-[#F8FAFC]">
                          <td className="px-5 py-3.5 font-bold tabular-nums text-[#1D4ED8]">
                            {s.code}
                          </td>
                          <td className="px-5 py-3.5 font-medium text-[#0F172A]">{s.name}</td>
                          <td className="px-5 py-3.5 tabular-nums">{s.default_minutes} min</td>
                          <td className="px-5 py-3.5 text-right">
                            <button
                              type="button"
                              onClick={() => openServiceEditor(s)}
                              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#E2E8F0] px-3 text-xs font-semibold text-[#0F172A] hover:border-[#1D4ED8] hover:text-[#1D4ED8]"
                            >
                              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                              Edit
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* No-Show Grace Period Card */}
              <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 card-shadow">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                  <div className="max-w-lg">
                    <div className="flex items-center gap-2">
                      <Clock className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                      <h2 className="text-base font-semibold text-[#0F172A]">
                        No-Show Grace Period
                      </h2>
                    </div>
                    <p className="mt-1 text-xs text-[#475569]">
                      Time allowed after calling a token before it is automatically marked as
                      No-Show ({noShowSettings.min_seconds}–{noShowSettings.max_seconds} seconds).
                      Applies to newly called tokens.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-end gap-2.5">
                    <div>
                      <label
                        htmlFor="grace-seconds-input"
                        className="block text-xs font-semibold text-[#475569]"
                      >
                        Grace period (seconds)
                      </label>
                      <input
                        id="grace-seconds-input"
                        type="number"
                        min={noShowSettings.min_seconds}
                        max={noShowSettings.max_seconds}
                        value={graceDraft}
                        onChange={(e) => setGraceDraft(Number(e.target.value))}
                        className="mt-1 min-h-[42px] w-32 rounded-lg border border-[#E2E8F0] px-3 text-sm font-semibold tabular-nums focus:border-[#1D4ED8] focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={savingGrace || graceDraft === noShowSettings.grace_period_seconds}
                      onClick={saveGracePeriod}
                      className="min-h-[42px] rounded-lg bg-[#1D4ED8] px-4 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:bg-[#94A3B8]"
                    >
                      {savingGrace ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </div>
              </section>
            </div>

            {/* Side Panel Editor on desktop, Modal Sheet on mobile/tablet */}
            {panelOpen && (
              <div className="fixed inset-0 z-40 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4 lg:static lg:z-auto lg:col-span-4 lg:block lg:bg-transparent lg:p-0">
              <aside className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl border border-[#E2E8F0] bg-white p-5 shadow-xl sm:max-w-md sm:rounded-xl lg:max-h-none lg:max-w-none lg:card-shadow">
                <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
                  <h3 className="text-base font-bold text-[#0F172A]">
                    {creatingCounter
                      ? 'Add Counter'
                      : editingCounter
                        ? `Edit ${editingCounter.name}`
                        : creatingService
                          ? 'Add Service'
                          : `Edit ${editingService?.name}`}
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCounter(null);
                      setCreatingCounter(false);
                      setEditingService(null);
                      setCreatingService(false);
                    }}
                    className="rounded p-1 text-[#475569] hover:bg-[#F8FAFC]"
                    aria-label="Close panel"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {(editingCounter || creatingCounter) && (
                  <div className="mt-4 space-y-4">
                    <div>
                      <label className="block text-xs font-semibold text-[#475569]">Name</label>
                      <input
                        type="text"
                        value={ctrName}
                        onChange={(e) => setCtrName(e.target.value)}
                        className="mt-1 min-h-[44px] w-full rounded-lg border border-[#E2E8F0] px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#475569]">Status</label>
                      <select
                        value={ctrStatus}
                        onChange={(e) => setCtrStatus(e.target.value as CounterStatus)}
                        className="mt-1 min-h-[44px] w-full rounded-lg border border-[#E2E8F0] px-3 text-sm"
                      >
                        <option value="open">Open</option>
                        <option value="paused">Paused</option>
                        <option value="closed">Closed</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#475569]">
                        Speed factor ({ctrSpeed}× — above 1.0 is slower)
                      </label>
                      <input
                        type="number"
                        step={0.1}
                        min={0.5}
                        max={3.0}
                        value={ctrSpeed}
                        onChange={(e) => setCtrSpeed(Number(e.target.value))}
                        className="mt-1 min-h-[44px] w-full rounded-lg border border-[#E2E8F0] px-3 text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#475569] mb-2">
                        Supported services
                      </label>
                      <div className="space-y-2">
                        {services.map((s) => (
                          <label
                            key={s.id}
                            className="flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-sm"
                          >
                            <input
                              type="checkbox"
                              checked={ctrServiceIds.includes(s.id)}
                              onChange={() => toggleServiceId(s.id)}
                              className="h-4 w-4 rounded border-[#E2E8F0] text-[#1D4ED8]"
                            />
                            <span>
                              {s.name} ({s.code})
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={saving || !ctrName.trim()}
                      onClick={saveCounter}
                      className="flex h-11 w-full items-center justify-center rounded-lg bg-[#1D4ED8] text-sm font-semibold text-white hover:bg-[#1E40AF] disabled:bg-[#94A3B8]"
                    >
                      Save counter
                    </button>
                  </div>
                )}

                {(editingService || creatingService) && (
                  <div className="mt-4 space-y-4">
                    <div>
                      <label className="block text-xs font-semibold text-[#475569]">
                        Short code (e.g. D, W)
                      </label>
                      <input
                        type="text"
                        maxLength={8}
                        value={svcCode}
                        onChange={(e) => setSvcCode(e.target.value)}
                        className="mt-1 min-h-[44px] w-full rounded-lg border border-[#E2E8F0] px-3 text-sm uppercase"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#475569]">
                        Service name
                      </label>
                      <input
                        type="text"
                        value={svcName}
                        onChange={(e) => setSvcName(e.target.value)}
                        className="mt-1 min-h-[44px] w-full rounded-lg border border-[#E2E8F0] px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#475569]">
                        Default time (minutes)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={120}
                        value={svcMins}
                        onChange={(e) => setSvcMins(Math.max(1, Number(e.target.value)))}
                        className="mt-1 min-h-[44px] w-full rounded-lg border border-[#E2E8F0] px-3 text-sm tabular-nums"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={saving || !svcCode.trim() || !svcName.trim()}
                      onClick={saveService}
                      className="flex h-11 w-full items-center justify-center rounded-lg bg-[#1D4ED8] text-sm font-semibold text-white hover:bg-[#1E40AF] disabled:bg-[#94A3B8]"
                    >
                      Save service
                    </button>
                  </div>
                )}
              </aside>
              </div>
            )}
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
