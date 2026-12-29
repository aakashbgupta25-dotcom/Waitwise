import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Accessibility,
  ArrowLeftRight,
  BellRing,
  CheckCircle2,
  Clock,
  Keyboard,
  Loader2,
  PauseCircle,
  PlayCircle,
  Plus,
  RotateCcw,
  UserCheck,
  UserX,
} from 'lucide-react';
import { api, usePolling } from '../api/client';
import { AdminLayout } from '../components/AdminLayout';
import { OfflineBanner } from '../components/OfflineBanner';
import { CounterStatusChip, TokenStatusChip } from '../components/StatusChip';
import type { ToastMessage } from '../components/Toast';
import { STRINGS } from '../i18n/en';
import type { CounterDetail, ServiceItem, TokenBrief } from '../types';

function formatElapsed(isoDate: string | null, nowMs: number): string {
  if (!isoDate) return '00:00';
  const start = new Date(isoDate + (isoDate.endsWith('Z') ? '' : 'Z')).getTime();
  const diffSec = Math.max(0, Math.floor((nowMs - start) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getRemainingSeconds(deadlineIso: string | null | undefined, nowMs: number): number | null {
  if (!deadlineIso) return null;
  const end = new Date(deadlineIso + (deadlineIso.endsWith('Z') ? '' : 'Z')).getTime();
  return Math.max(0, Math.ceil((end - nowMs) / 1000));
}

function formatCountdown(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function OperatorPage({
  onToast,
}: {
  onToast: (msg: string, tone?: ToastMessage['tone']) => void;
}) {
  const [selectedCounterId, setSelectedCounterId] = useState<number | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Override modal state
  const [reassignTarget, setReassignTarget] = useState<TokenBrief | null>(null);
  const [overrideCounterId, setOverrideCounterId] = useState<number | null>(null);
  const [overrideReason, setOverrideReason] = useState('');

  // Walk-in modal state
  const [showWalkIn, setShowWalkIn] = useState(false);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [walkInServiceId, setWalkInServiceId] = useState<number | null>(null);
  const [walkInPriority, setWalkInPriority] = useState(false);

  const fetchCounters = useCallback(() => api.getCounters(), []);
  const { data: counters, loading, offline, lastUpdated, refresh } = usePolling<CounterDetail[]>(
    fetchCounters,
    3000
  );

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (counters && counters.length > 0 && selectedCounterId === null) {
      setSelectedCounterId(counters[0].id);
    }
  }, [counters, selectedCounterId]);

  useEffect(() => {
    api.getServices().then(setServices).catch(() => {});
  }, []);

  const currentCounter = useMemo(
    () => counters?.find((c) => c.id === selectedCounterId) ?? counters?.[0] ?? null,
    [counters, selectedCounterId]
  );

  const activeToken = currentCounter?.current_token ?? null;
  const calledRemainingSeconds =
    activeToken?.status === 'called'
      ? getRemainingSeconds(activeToken.no_show_deadline, nowMs)
      : null;

  // Trigger immediate backend sync when grace countdown hits 0
  useEffect(() => {
    if (activeToken?.status === 'called' && calledRemainingSeconds === 0) {
      const t = window.setTimeout(() => {
        void refresh();
      }, 600);
      return () => window.clearTimeout(t);
    }
  }, [activeToken?.status, calledRemainingSeconds, refresh]);

  const handleCallNext = useCallback(async () => {
    if (!currentCounter || busyAction) return;
    setBusyAction('next');
    try {
      const res = await api.callNext(currentCounter.id);
      if (res.token) {
        onToast(`Calling ${res.token.number}`, 'success');
      } else {
        onToast(STRINGS.operator.noOneWaiting, 'info');
      }
      await refresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to call next', 'error');
    } finally {
      setBusyAction(null);
    }
  }, [currentCounter, busyAction, onToast, refresh]);

  const handleTokenAction = useCallback(
    async (action: 'recall' | 'start' | 'complete' | 'no-show') => {
      if (!activeToken || busyAction) return;
      setBusyAction(action);
      try {
        await api.tokenAction(activeToken.id, action);
        const labels = {
          recall: `Recalled ${activeToken.number}`,
          start: `Started serving ${activeToken.number}`,
          complete: `Completed ${activeToken.number}`,
          'no-show': `Marked ${activeToken.number} as no-show`,
        };
        onToast(labels[action], action === 'no-show' ? 'info' : 'success');
        await refresh();
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Action failed', 'error');
      } finally {
        setBusyAction(null);
      }
    },
    [activeToken, busyAction, onToast, refresh]
  );

  const handleTogglePause = async () => {
    if (!currentCounter || busyAction) return;
    const nextStatus = currentCounter.status === 'open' ? 'paused' : 'open';
    setBusyAction('status');
    try {
      await api.patchCounter(currentCounter.id, { status: nextStatus });
      onToast(
        nextStatus === 'paused'
          ? `${currentCounter.name} paused — waiting tokens reassigned`
          : `${currentCounter.name} is now open`,
        'info'
      );
      await refresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update status', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  // Keyboard shortcuts: N call next, S start, C complete, R recall
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (reassignTarget || showWalkIn) return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      const key = e.key.toLowerCase();
      if (key === 'n' && !activeToken && currentCounter?.status === 'open') {
        e.preventDefault();
        void handleCallNext();
      } else if (key === 's' && activeToken?.status === 'called') {
        e.preventDefault();
        void handleTokenAction('start');
      } else if (key === 'c' && (activeToken?.status === 'serving' || activeToken?.status === 'called')) {
        e.preventDefault();
        void handleTokenAction('complete');
      } else if (key === 'r' && activeToken?.status === 'called') {
        e.preventDefault();
        void handleTokenAction('recall');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    reassignTarget,
    showWalkIn,
    activeToken,
    currentCounter?.status,
    handleCallNext,
    handleTokenAction,
  ]);

  const openReassignModal = (tok: TokenBrief) => {
    setReassignTarget(tok);
    setOverrideReason('');
    const eligible = (counters ?? []).filter(
      (c) =>
        c.id !== currentCounter?.id &&
        c.status === 'open' &&
        c.services.some((s) => s.id === tok.service_id)
    );
    setOverrideCounterId(eligible[0]?.id ?? null);
  };

  const submitReassign = async () => {
    if (!reassignTarget || !overrideCounterId || overrideReason.trim().length < 2) return;
    setBusyAction('reassign');
    try {
      const updated = await api.reassignToken(
        reassignTarget.id,
        overrideCounterId,
        overrideReason.trim()
      );
      onToast(`Reassigned ${updated.number} to ${updated.counter_name}`, 'success');
      setReassignTarget(null);
      await refresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Override failed', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const submitWalkIn = async () => {
    if (!walkInServiceId) return;
    setBusyAction('walkin');
    try {
      const tok = await api.createToken({
        service_id: walkInServiceId,
        priority: walkInPriority,
        priority_reason: walkInPriority ? 'Help desk priority' : undefined,
        walk_in: true,
      });
      onToast(`Issued walk-in token ${tok.number} → ${tok.counter_name}`, 'success');
      setShowWalkIn(false);
      setWalkInPriority(false);
      await refresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to create token', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const eligibleForReassign = useMemo(() => {
    if (!reassignTarget || !counters) return [];
    return counters.filter(
      (c) =>
        c.id !== currentCounter?.id &&
        c.status === 'open' &&
        c.services.some((s) => s.id === reassignTarget.service_id)
    );
  }, [reassignTarget, counters, currentCounter?.id]);

  return (
    <AdminLayout>
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <h1 className="text-[28px] font-bold text-[#0F172A]">{STRINGS.operator.title}</h1>
              <p className="text-sm text-[#475569]">Call, start, complete, recall, or reassign tokens</p>
            </div>

            {counters && currentCounter && (
              <div className="flex items-center gap-2.5">
                <select
                  aria-label="Select counter"
                  value={currentCounter.id}
                  onChange={(e) => setSelectedCounterId(Number(e.target.value))}
                  className="min-h-[44px] rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm font-semibold text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
                >
                  {counters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.queue_length} waiting)
                    </option>
                  ))}
                </select>
                <CounterStatusChip status={currentCounter.status} />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {currentCounter && (
              <button
                type="button"
                onClick={handleTogglePause}
                disabled={busyAction !== null}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3.5 text-sm font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
              >
                {currentCounter.status === 'open' ? (
                  <>
                    <PauseCircle className="h-4 w-4 text-[#B45309]" aria-hidden="true" />
                    {STRINGS.operator.pauseCounter}
                  </>
                ) : (
                  <>
                    <PlayCircle className="h-4 w-4 text-[#15803D]" aria-hidden="true" />
                    {STRINGS.operator.openCounter}
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setWalkInServiceId(services.find((s) => s.available)?.id ?? services[0]?.id ?? null);
                setShowWalkIn(true);
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3.5 text-sm font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE]/40"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {STRINGS.operator.walkIn}
            </button>
          </div>
        </div>

        <OfflineBanner offline={offline} lastUpdated={lastUpdated} />

        {currentCounter && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-white px-4 py-2.5 text-xs text-[#475569]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[#0F172A]">{currentCounter.name} services:</span>
              {currentCounter.services.map((s) => (
                <span
                  key={s.id}
                  className="rounded-md bg-[#F8FAFC] px-2 py-0.5 font-medium text-[#0F172A] border border-[#E2E8F0]"
                >
                  {s.name} ({s.code})
                </span>
              ))}
              <span className="ml-2 tabular-nums">
                Speed factor: <strong>{currentCounter.speed_factor}×</strong> · Served today:{' '}
                <strong>{currentCounter.served_today}</strong>
              </span>
            </div>
            <span className="hidden items-center gap-1.5 sm:inline-flex">
              <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
              {STRINGS.operator.shortcuts}
            </span>
          </div>
        )}

        {loading && !counters ? (
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="h-80 animate-pulse rounded-xl border border-[#E2E8F0] bg-white" />
            <div className="h-80 animate-pulse rounded-xl border border-[#E2E8F0] bg-white" />
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-12">
            {/* NOW SERVING Panel */}
            <section className="rounded-xl border border-[#E2E8F0] bg-white p-6 card-shadow lg:col-span-6">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
                  {STRINGS.operator.nowServing}
                </h2>
                {activeToken && <TokenStatusChip status={activeToken.status} />}
              </div>

              {activeToken ? (
                <div className="mt-5">
                  <div className="flex items-baseline justify-between gap-4">
                    <div className="text-[64px] font-extrabold leading-none tracking-tight tabular-nums text-[#0F172A]">
                      {activeToken.number}
                    </div>
                    <div className="text-right">
                      <div className="text-xs text-[#475569]">Elapsed</div>
                      <div className="text-2xl font-bold tabular-nums text-[#1D4ED8]">
                        {formatElapsed(activeToken.started_at ?? activeToken.called_at, nowMs)}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="text-lg font-semibold text-[#0F172A]">
                      {activeToken.service_name}
                    </span>
                    {activeToken.priority && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#DBEAFE] px-2.5 py-0.5 text-xs font-semibold text-[#1D4ED8]">
                        <Accessibility className="h-3.5 w-3.5" aria-hidden="true" />
                        Priority
                      </span>
                    )}
                  </div>

                  {activeToken.status === 'called' && calledRemainingSeconds !== null && (
                    <div
                      className={`mt-4 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                        calledRemainingSeconds === 0
                          ? 'border-red-300 bg-red-100 text-red-900'
                          : calledRemainingSeconds < 30
                            ? 'border-red-200 bg-red-50 text-red-800'
                            : calledRemainingSeconds <= 60
                              ? 'border-amber-200 bg-amber-50 text-amber-800'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      }`}
                    >
                      <div>
                        <div className="text-xs font-bold uppercase tracking-wider">
                          {calledRemainingSeconds === 0
                            ? 'Grace period expired'
                            : 'Customer must arrive within'}
                        </div>
                        <div className="text-xs opacity-85">
                          {calledRemainingSeconds === 0
                            ? 'Automatically marking No-Show…'
                            : `Assigned to ${currentCounter?.name ?? 'Counter'}`}
                        </div>
                      </div>
                      <div className="text-3xl font-extrabold tabular-nums">
                        {formatCountdown(calledRemainingSeconds)}
                      </div>
                    </div>
                  )}

                  <div className="mt-6 grid grid-cols-2 gap-3">
                    {activeToken.status === 'called' && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => handleTokenAction('start')}
                        className="col-span-2 flex h-12 items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-base font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-60"
                      >
                        <UserCheck className="h-5 w-5" aria-hidden="true" />
                        {STRINGS.operator.startService} (S)
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleTokenAction('complete')}
                      className={`flex h-12 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold disabled:opacity-60 ${
                        activeToken.status === 'serving'
                          ? 'col-span-2 bg-[#15803D] text-white hover:bg-emerald-800'
                          : 'border border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      {STRINGS.operator.complete} (C)
                    </button>

                    {activeToken.status === 'called' && (
                      <>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleTokenAction('recall')}
                          className="flex h-12 items-center justify-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-4 text-sm font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-60"
                        >
                          <RotateCcw className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                          {STRINGS.operator.recall} (R)
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleTokenAction('no-show')}
                          className="col-span-2 flex h-11 items-center justify-center gap-2 rounded-lg border border-[#B91C1C]/40 bg-white px-4 text-sm font-semibold text-[#B91C1C] hover:bg-[#FEE2E2]/40 disabled:opacity-60"
                        >
                          <UserX className="h-4 w-4" aria-hidden="true" />
                          {STRINGS.operator.noShow}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <div className="mt-8 flex flex-col items-center justify-center rounded-xl border border-dashed border-[#E2E8F0] bg-[#F8FAFC] p-8 text-center">
                  <p className="text-base font-medium text-[#475569]">
                    {STRINGS.operator.noActiveToken}
                  </p>
                  <button
                    type="button"
                    disabled={
                      busyAction !== null ||
                      currentCounter?.status !== 'open' ||
                      (currentCounter?.queue_length ?? 0) === 0
                    }
                    onClick={handleCallNext}
                    className="mt-5 flex h-12 w-full max-w-xs items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-6 text-base font-semibold text-white hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:bg-[#94A3B8]"
                  >
                    {busyAction === 'next' ? (
                      <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                    ) : (
                      <BellRing className="h-5 w-5" aria-hidden="true" />
                    )}
                    {STRINGS.operator.callNext} (N)
                  </button>
                </div>
              )}
            </section>

            {/* NEXT IN QUEUE Panel */}
            <section className="rounded-xl border border-[#E2E8F0] bg-white p-6 card-shadow lg:col-span-6">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#475569]">
                  {STRINGS.operator.nextInQueue} ({currentCounter?.queue_length ?? 0})
                </h2>
                {!activeToken && currentCounter && currentCounter.queue_length > 0 && currentCounter.status === 'open' && (
                  <button
                    type="button"
                    onClick={handleCallNext}
                    disabled={busyAction !== null}
                    className="text-xs font-semibold text-[#1D4ED8] hover:underline"
                  >
                    Call top token →
                  </button>
                )}
              </div>

              {!currentCounter || currentCounter.waiting_tokens.length === 0 ? (
                <div className="mt-6 rounded-xl border border-dashed border-[#E2E8F0] bg-[#F8FAFC] p-8 text-center text-sm text-[#475569]">
                  {STRINGS.operator.noOneWaiting}
                </div>
              ) : (
                <div className="mt-4 divide-y divide-[#E2E8F0]">
                  {currentCounter.waiting_tokens.map((tok, idx) => (
                    <div
                      key={tok.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                    >
                      <div className="flex items-center gap-3">
                        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#F8FAFC] text-xs font-bold tabular-nums text-[#475569] border border-[#E2E8F0]">
                          {idx + 1}
                        </span>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-base font-bold tabular-nums text-[#0F172A]">
                              {tok.number}
                            </span>
                            <span className="text-sm text-[#475569]">{tok.service_name}</span>
                            {tok.priority && (
                              <span className="rounded-full bg-[#DBEAFE] px-2 py-0.5 text-[11px] font-semibold text-[#1D4ED8]">
                                Priority
                              </span>
                            )}
                            {tok.over_30_min && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#FEE2E2] px-2 py-0.5 text-[11px] font-semibold text-[#B91C1C]">
                                <Clock className="h-3 w-3" aria-hidden="true" />
                                30+ min
                              </span>
                            )}
                          </div>
                          <div className="text-xs tabular-nums text-[#475569]">
                            Waiting {Math.round(tok.wait_so_far_minutes)} min
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => openReassignModal(tok)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0F172A] hover:border-[#1D4ED8] hover:text-[#1D4ED8]"
                      >
                        <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
                        {STRINGS.operator.reassign}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      {/* Reassign / Override Modal */}
      {reassignTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-[#0F172A]">
              {STRINGS.operator.overrideTitle}: {reassignTarget.number}
            </h3>
            <p className="mt-1 text-xs text-[#475569]">
              Service: {reassignTarget.service_name} · Only eligible open counters are shown.
            </p>

            {eligibleForReassign.length === 0 ? (
              <p className="mt-4 rounded-lg bg-[#FEF3C7] p-3 text-sm text-[#B45309]">
                No other open counters support {reassignTarget.service_name}.
              </p>
            ) : (
              <div className="mt-4 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-[#475569]">
                    Target counter
                  </label>
                  <select
                    value={overrideCounterId ?? ''}
                    onChange={(e) => setOverrideCounterId(Number(e.target.value))}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-[#E2E8F0] px-3 text-sm"
                  >
                    {eligibleForReassign.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.queue_length} waiting · ~{Math.round(c.estimated_wait_minutes)} min)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#475569]">
                    Reason (required)
                  </label>
                  <input
                    type="text"
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder={STRINGS.operator.overrideReasonPlaceholder}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-[#E2E8F0] px-3 text-sm focus:border-[#1D4ED8] focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReassignTarget(null)}
                className="min-h-[44px] rounded-lg border border-[#E2E8F0] px-4 text-sm font-semibold text-[#0F172A]"
              >
                Cancel
              </button>
              {eligibleForReassign.length > 0 && (
                <button
                  type="button"
                  disabled={
                    !overrideCounterId || overrideReason.trim().length < 2 || busyAction === 'reassign'
                  }
                  onClick={submitReassign}
                  className="min-h-[44px] rounded-lg bg-[#1D4ED8] px-4 text-sm font-semibold text-white hover:bg-[#1E40AF] disabled:bg-[#94A3B8]"
                >
                  Confirm reassign
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Walk-in Help Desk Token Modal */}
      {showWalkIn && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-[#0F172A]">Issue Walk-in Token</h3>
            <p className="mt-1 text-xs text-[#475569]">
              For visitors without a smartphone. WaitWise assigns the optimal counter automatically.
            </p>
            <div className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#475569]">Service</label>
                <select
                  value={walkInServiceId ?? ''}
                  onChange={(e) => setWalkInServiceId(Number(e.target.value))}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-[#E2E8F0] px-3 text-sm"
                >
                  {services.map((s) => (
                    <option key={s.id} value={s.id} disabled={!s.available}>
                      {s.name} ({s.available ? `~${s.estimated_wait_minutes ?? s.default_minutes} min` : 'Unavailable'})
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex min-h-[44px] items-center gap-2.5 text-sm font-medium text-[#0F172A]">
                <input
                  type="checkbox"
                  checked={walkInPriority}
                  onChange={(e) => setWalkInPriority(e.target.checked)}
                  className="h-4 w-4 rounded border-[#E2E8F0] text-[#1D4ED8]"
                />
                Priority token (senior, disability, pregnancy)
              </label>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowWalkIn(false)}
                className="min-h-[44px] rounded-lg border border-[#E2E8F0] px-4 text-sm font-semibold text-[#0F172A]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!walkInServiceId || busyAction === 'walkin'}
                onClick={submitWalkIn}
                className="min-h-[44px] rounded-lg bg-[#1D4ED8] px-4 text-sm font-semibold text-white hover:bg-[#1E40AF] disabled:bg-[#94A3B8]"
              >
                Create token
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
