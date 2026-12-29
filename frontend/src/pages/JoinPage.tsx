import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Accessibility,
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  FileCheck2,
  Loader2,
  Ticket,
  UserCog,
} from 'lucide-react';
import { api, getOrCreateDeviceId, setCustomerAccessToken, usePolling } from '../api/client';
import { BrandLogo } from '../components/BrandLogo';
import { CrowdBadge } from '../components/CrowdBadge';
import { OfflineBanner } from '../components/OfflineBanner';
import type { ToastMessage } from '../components/Toast';
import { LanguageSwitcher, useLanguage } from '../context/LanguageContext';
import { STRINGS } from '../i18n/en';
import type { CrowdLevel, ServiceItem, TokenDetail } from '../types';
import { unlockAudio } from '../utils/sound';

function serviceIcon(code: string) {
  switch (code) {
    case 'D':
      return ArrowDownToLine;
    case 'W':
      return ArrowUpFromLine;
    case 'A':
      return UserCog;
    default:
      return FileCheck2;
  }
}

export function JoinPage({
  onToast,
}: {
  onToast: (msg: string, tone?: ToastMessage['tone']) => void;
}) {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const [selectedServiceId, setSelectedServiceId] = useState<number | null>(null);
  const [priority, setPriority] = useState(false);
  const [priorityReason, setPriorityReason] = useState<string>(t.join.priorityReasons[0]);
  const [submitting, setSubmitting] = useState(false);
  const [activeToken, setActiveToken] = useState<TokenDetail | null>(null);

  const fetchServices = useCallback(() => api.getServices(), []);
  const { data: services, loading, error, offline, lastUpdated, refresh } = usePolling<ServiceItem[]>(
    fetchServices,
    3000
  );

  // Sync priority reason default when language changes
  useEffect(() => {
    setPriorityReason(t.join.priorityReasons[0]);
  }, [t]);

  // Restore active token if customer refreshed or reopened page
  useEffect(() => {
    const savedId = localStorage.getItem('crowdguard_active_token_id');
    if (!savedId) return;
    api
      .getToken(savedId)
      .then((tok) => {
        if (tok.status === 'waiting' || tok.status === 'called' || tok.status === 'serving') {
          setActiveToken(tok);
        } else {
          localStorage.removeItem('crowdguard_active_token_id');
        }
      })
      .catch(() => {
        localStorage.removeItem('crowdguard_active_token_id');
      });
  }, []);

  const crowdLevel: CrowdLevel = useMemo(() => {
    if (!services) return 'Low';
    const totalWaiting = services.reduce((acc, s) => acc + s.waiting_count, 0);
    if (totalWaiting <= 5) return 'Low';
    if (totalWaiting <= 14) return 'Medium';
    return 'High';
  }, [services]);

  const anyAvailable = useMemo(
    () => Boolean(services?.some((s) => s.available)),
    [services]
  );

  const handleGetToken = async () => {
    if (!selectedServiceId || submitting) return;
    unlockAudio();
    setSubmitting(true);
    try {
      const deviceId = getOrCreateDeviceId();
      const token = await api.createToken({
        service_id: selectedServiceId,
        priority,
        priority_reason: priority ? priorityReason : undefined,
        device_id: deviceId,
      });
      localStorage.setItem('crowdguard_active_token_id', String(token.id));
      setCustomerAccessToken(token.id, token.customer_access_token);
      if (token.existing_token_reused) {
        onToast(t.join.activeTokenFound, 'info');
      }
      navigate(`/token/${token.id}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to issue token';
      onToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-28 sm:pb-10">
      <div className="mx-auto max-w-md px-4 pt-4 sm:pt-6">
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
          <Link to="/" className="flex items-center gap-2.5">
            <BrandLogo size={36} />
            <div>
              <span className="block text-lg font-extrabold leading-tight tracking-tight text-[#0F172A]">
                {t.brandShort}
              </span>
              <p className="text-xs font-medium text-[#475569]">{t.branchName}</p>
            </div>
          </Link>
          <div className="flex items-center gap-2">
            <LanguageSwitcher />
            <CrowdBadge level={crowdLevel} />
          </div>
        </header>

        <div className="mt-4 space-y-4">
          <OfflineBanner offline={offline} lastUpdated={lastUpdated} />

          {/* Existing active token quick-return banner */}
          {activeToken && (
            <Link
              to={`/token/${activeToken.id}`}
              className="flex items-center justify-between rounded-xl border border-[#1D4ED8]/30 bg-[#DBEAFE] px-4 py-3 text-sm text-[#0F172A]"
            >
              <div className="flex items-center gap-2.5">
                <Ticket className="h-5 w-5 text-[#1D4ED8]" aria-hidden="true" />
                <div>
                  <div className="font-semibold">
                    {t.token.yourToken}: <span className="tabular-nums">{activeToken.number}</span>
                  </div>
                  <div className="text-xs text-[#475569]">
                    {activeToken.service_name} · {activeToken.counter_name ?? ''}
                  </div>
                </div>
              </div>
              <span className="font-semibold text-[#1D4ED8]">View</span>
            </Link>
          )}

          <div>
            <h1 className="text-2xl font-bold leading-tight text-[#0F172A] sm:text-[28px]">
              {t.join.heading}
            </h1>
            <p className="mt-1 text-sm text-[#475569]">{t.join.subtitle}</p>
          </div>

          {error && !services && (
            <div className="rounded-xl border border-[#B91C1C]/30 bg-white p-4 text-sm text-[#B91C1C]">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => void refresh()}
                className="mt-3 rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs font-semibold text-[#0F172A]"
              >
                {STRINGS.states.retry}
              </button>
            </div>
          )}

          {/* Loading skeletons */}
          {loading && !services && (
            <div className="space-y-3">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="h-[74px] animate-pulse rounded-xl border border-[#E2E8F0] bg-white"
                />
              ))}
            </div>
          )}

          {services && !anyAvailable && (
            <div className="flex items-start gap-3 rounded-xl border border-[#B45309]/30 bg-[#FEF3C7] p-4 text-sm text-[#B45309]">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <p className="font-medium">{t.join.noServicesAvailable}</p>
            </div>
          )}

          {/* Service selection cards */}
          {services && (
            <div className="space-y-3" role="radiogroup" aria-label="Select service">
              {services.map((svc) => {
                const Icon = serviceIcon(svc.code);
                const selected = selectedServiceId === svc.id;
                const disabled = !svc.available;
                return (
                  <button
                    key={svc.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => setSelectedServiceId(svc.id)}
                    role="radio"
                    aria-checked={selected}
                    className={`flex min-h-[72px] w-full items-center justify-between gap-3 rounded-xl border p-4 text-left card-shadow focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] ${
                      disabled
                        ? 'cursor-not-allowed border-[#E2E8F0] bg-[#F8FAFC] opacity-60'
                        : selected
                          ? 'border-2 border-[#1D4ED8] bg-[#DBEAFE]'
                          : 'border-[#E2E8F0] bg-white hover:border-[#1D4ED8]/50'
                    }`}
                  >
                    <div className="flex items-center gap-3.5">
                      <div
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${
                          selected
                            ? 'bg-[#1D4ED8] text-white'
                            : 'bg-[#F8FAFC] text-[#1D4ED8] border border-[#E2E8F0]'
                        }`}
                      >
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <div>
                        <div className="text-base font-semibold text-[#0F172A]">{svc.name}</div>
                        <div className="text-xs text-[#475569]">
                          {disabled
                            ? t.join.unavailableService
                            : `${svc.waiting_count} waiting · Code ${svc.code}`}
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      {disabled ? (
                        <span className="text-xs font-semibold text-[#B91C1C]">Unavailable</span>
                      ) : (
                        <span className="text-base font-bold tabular-nums text-[#0F172A]">
                          ~{svc.estimated_wait_minutes ?? svc.default_minutes} min
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Priority option */}
          <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
            <label className="flex min-h-[44px] cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={priority}
                onChange={(e) => setPriority(e.target.checked)}
                className="mt-1 h-5 w-5 rounded border-[#E2E8F0] text-[#1D4ED8] focus:ring-[#1D4ED8]"
              />
              <div className="flex-1">
                <div className="flex items-center gap-1.5 text-base font-medium text-[#0F172A]">
                  <Accessibility className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                  {t.join.priorityLabel}
                </div>
                <div className="text-xs text-[#475569]">{t.join.priorityHint}</div>
              </div>
            </label>

            {priority && (
              <div className="mt-3 pl-8">
                <select
                  aria-label="Priority category"
                  value={priorityReason}
                  onChange={(e) => setPriorityReason(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
                >
                  {t.join.priorityReasons.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <p className="text-center text-xs text-[#475569]">{t.join.approxNote}</p>

          {/* Desktop / tablet inline action */}
          <div className="hidden pt-2 sm:block">
            <button
              type="button"
              disabled={!selectedServiceId || submitting}
              onClick={handleGetToken}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-5 text-base font-semibold text-white hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:bg-[#94A3B8]"
            >
              {submitting && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
              {submitting ? t.join.gettingToken : t.join.getToken}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile sticky bottom action */}
      <div className="fixed inset-x-0 bottom-0 border-t border-[#E2E8F0] bg-white/95 p-4 backdrop-blur sm:hidden">
        <button
          type="button"
          disabled={!selectedServiceId || submitting}
          onClick={handleGetToken}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-5 text-base font-semibold text-white hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:bg-[#94A3B8]"
        >
          {submitting && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
          {submitting ? t.join.gettingToken : t.join.getToken}
        </button>
      </div>
    </div>
  );
}
