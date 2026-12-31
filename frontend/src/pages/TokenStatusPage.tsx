import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Accessibility,
  ArrowLeftRight,
  Bell,
  BellRing,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  HelpCircle,
  Loader2,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { api, usePolling } from '../api/client';
import { OfflineBanner } from '../components/OfflineBanner';
import { TokenStatusChip } from '../components/StatusChip';
import type { ToastMessage } from '../components/Toast';
import { WaitTimePrediction } from '../components/WaitTimePrediction';
import { SponsoredAdCard } from '../components/SponsoredAdCard';
import { NotificationCentre } from '../components/NotificationCentre';
import { LanguageSwitcher, useLanguage } from '../context/LanguageContext';
import { STRINGS } from '../i18n/en';
import type { AdvertisementCustomer, TokenDetail, TokenStatus } from '../types';
import { playChime, playMessageRingtone, triggerVibration, unlockAudio } from '../utils/sound';

function stepIndexForStatus(status: TokenStatus): number {
  switch (status) {
    case 'waiting':
      return 1;
    case 'called':
      return 2;
    case 'serving':
      return 3;
    case 'completed':
      return 4;
    default:
      return 0;
  }
}

async function recordAdClickSilently(advertisementId: number, tokenId: number): Promise<void> {
  try {
    await api.recordAdClick(advertisementId, tokenId);
  } catch {
    return;
  }
}

export function TokenStatusPage({
  onToast,
}: {
  onToast: (msg: string, tone?: ToastMessage['tone']) => void;
}) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t } = useLanguage();

  const [cancelling, setCancelling] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [showCounterPicker, setShowCounterPicker] = useState(false);
  const [showTimeline, setShowTimeline] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [ringtoneMuted, setRingtoneMuted] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(
    typeof Notification !== 'undefined' ? Notification.permission : 'denied'
  );

  const prevStatusRef = useRef<string | null>(null);
  const prevCalledAtRef = useRef<string | null>(null);
  const prevNearTurnRef = useRef<boolean>(false);
  const lowTimeNotifiedForRef = useRef<string | null>(null);
  const noShowNotifiedForRef = useRef<number | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Unlock mobile browser audio on any touch/click so ringtone plays reliably when called
  useEffect(() => {
    const handleUnlock = () => {
      unlockAudio();
      setAudioUnlocked(true);
    };
    window.addEventListener('pointerdown', handleUnlock, { once: true });
    return () => window.removeEventListener('pointerdown', handleUnlock);
  }, []);

  const fetchToken = useCallback(() => {
    if (!id) throw new Error('Missing token ID');
    return api.getToken(id);
  }, [id]);

  const { data: token, loading, error, offline, lastUpdated, refresh, setData } =
    usePolling<TokenDetail>(fetchToken, 3000);

  const [sponsoredAds, setSponsoredAds] = useState<AdvertisementCustomer[]>([]);
  const firedAdImpressionsRef = useRef<Set<string>>(new Set());
  const lastAdIdsRef = useRef<number[]>([]);

  useEffect(() => {
    if (!token || token.status !== 'waiting') {
      setSponsoredAds([]);
      return;
    }

    let active = true;
    const loadAds = async () => {
      try {
        const ads = await api.getEligibleAds(token.id);
        if (!active) return;
        const visible = ads.slice(0, 2);
        const visibleIds = visible.map((ad) => ad.id);
        const sameAds =
          lastAdIdsRef.current.length === visibleIds.length &&
          visibleIds.every((id, index) => id === lastAdIdsRef.current[index]);
        if (!sameAds) {
          lastAdIdsRef.current = visibleIds;
          setSponsoredAds(visible);
        }
      } catch {
        if (active) setSponsoredAds([]);
      }
    };

    void loadAds();
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadAds();
    }, 30000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [token?.id, token?.status]);

  const handleVisibleImpression = useCallback(
    async (ad: AdvertisementCustomer) => {
      if (!token) return;
      const dedupeKey = `imp:${ad.id}:${token.id}`;
      if (firedAdImpressionsRef.current.has(dedupeKey)) return;
      firedAdImpressionsRef.current.add(dedupeKey);
      try {
        await api.recordAdImpression(ad.id, token.id);
      } catch {
        firedAdImpressionsRef.current.delete(dedupeKey);
      }
    },
    [token?.id]
  );

  const handleAdClick = (ad: AdvertisementCustomer) => {
    if (token) {
      void recordAdClickSilently(ad.id, token.id);
    }
    window.open(ad.destination_url, '_blank', 'noopener,noreferrer');
  };

  // Save active token ID for refresh recovery; trigger sound/vibration/browser notification on state transitions
  useEffect(() => {
    if (!token) return;

    if (token.status === 'waiting' || token.status === 'called' || token.status === 'serving') {
      localStorage.setItem('crowdguard_active_token_id', String(token.id));
    } else {
      const saved = localStorage.getItem('crowdguard_active_token_id');
      if (saved === String(token.id)) {
        localStorage.removeItem('crowdguard_active_token_id');
      }
    }

    const isNewlyCalled =
      token.status === 'called' &&
      (prevStatusRef.current !== 'called' ||
        (token.called_at !== null && token.called_at !== prevCalledAtRef.current));

    if (isNewlyCalled) {
      setRingtoneMuted(false);
      playMessageRingtone();
      triggerVibration([350, 150, 350, 150, 500]);
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification(`${token.number} — ${t.token.yourTurnTitle}`, {
          body: t.token.yourTurnSubtitle(token.counter_name ?? 'Counter'),
        });
      }
    }

    if (token.near_turn && !prevNearTurnRef.current && token.status === 'waiting') {
      playChime(false);
      triggerVibration([150]);
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification(`${token.number} — ${t.token.nearTurnTitle}`, {
          body: t.token.nearTurnBody,
        });
      }
    }

    if (token.status === 'no_show' && noShowNotifiedForRef.current !== token.id) {
      noShowNotifiedForRef.current = token.id;
      if (prevStatusRef.current === 'called') {
        playChime(false);
        triggerVibration([200, 100, 200]);
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification(`${token.number} — Marked No-Show`, {
            body:
              token.no_show_reason ??
              'Your token was marked as No-Show because you did not arrive within the allowed time.',
          });
        }
      }
    }

    prevStatusRef.current = token.status;
    prevCalledAtRef.current = token.called_at;
    prevNearTurnRef.current = token.near_turn;
  }, [token, t]);

  const calledRemainingSeconds =
    token?.status === 'called' && token.no_show_deadline
      ? Math.max(
          0,
          Math.ceil(
            (new Date(
              token.no_show_deadline + (token.no_show_deadline.endsWith('Z') ? '' : 'Z')
            ).getTime() -
              nowMs) /
              1000
          )
        )
      : null;

  // Notify once when grace period drops <= 30s, and sync backend when it hits 0
  useEffect(() => {
    if (!token || token.status !== 'called' || calledRemainingSeconds === null) return;
    if (calledRemainingSeconds > 0 && calledRemainingSeconds <= 30) {
      const key = `${token.id}-${token.no_show_deadline}`;
      if (lowTimeNotifiedForRef.current !== key) {
        lowTimeNotifiedForRef.current = key;
        playChime(false);
        triggerVibration([180, 90, 180]);
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification(`${token.number} — Hurry to ${token.counter_name ?? 'Counter'}`, {
            body: `Less than ${calledRemainingSeconds} seconds remaining before automatic no-show.`,
          });
        }
      }
    } else if (calledRemainingSeconds === 0) {
      const tmr = window.setTimeout(() => {
        void refresh();
      }, 600);
      return () => window.clearTimeout(tmr);
    }
  }, [token, calledRemainingSeconds, refresh]);

  // Repeat phone message ringtone & vibration every 3.5s while status === 'called' unless muted
  useEffect(() => {
    if (token?.status !== 'called' || ringtoneMuted) return;
    const interval = window.setInterval(() => {
      playMessageRingtone();
      triggerVibration([300, 140, 300]);
    }, 3500);
    return () => window.clearInterval(interval);
  }, [token?.status, ringtoneMuted]);

  const requestNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    const perm = await Notification.requestPermission();
    setNotifPermission(perm);
    if (perm === 'granted') {
      onToast(t.token.alertsEnabled, 'success');
    }
  };

  const handleCancel = async () => {
    if (!token) return;
    setCancelling(true);
    try {
      const updated = await api.cancelToken(token.id);
      setData(updated);
      setShowCancelModal(false);
      localStorage.removeItem('crowdguard_active_token_id');
      onToast(t.token.cancelledTitle, 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to cancel', 'error');
    } finally {
      setCancelling(false);
    }
  };

  const handleSwitchCounter = async (counterId: number) => {
    if (!token) return;
    setSwitching(true);
    try {
      const updated = await api.reassignToken(token.id, counterId, 'Customer switched counter');
      setData(updated);
      setShowCounterPicker(false);
      onToast(`${updated.counter_name}`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to switch counter', 'error');
    } finally {
      setSwitching(false);
    }
  };

  if (loading && !token) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] px-4 pt-8">
        <div className="mx-auto max-w-md space-y-4">
          <div className="h-56 animate-pulse rounded-xl border border-[#E2E8F0] bg-white" />
          <div className="h-28 animate-pulse rounded-xl border border-[#E2E8F0] bg-white" />
        </div>
      </div>
    );
  }

  if (error && !token) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] px-4 pt-10">
        <div className="mx-auto max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6 text-center card-shadow">
          <XCircle className="mx-auto h-10 w-10 text-[#B91C1C]" aria-hidden="true" />
          <h1 className="mt-3 text-xl font-bold text-[#0F172A]">Token not found</h1>
          <p className="mt-1 text-sm text-[#475569]">{error}</p>
          <div className="mt-5 flex justify-center gap-3">
            <button
              type="button"
              onClick={() => void refresh()}
              className="min-h-[44px] rounded-lg border border-[#E2E8F0] px-4 text-sm font-semibold text-[#0F172A]"
            >
              {STRINGS.states.retry}
            </button>
            <Link
              to="/join"
              className="inline-flex min-h-[44px] items-center rounded-lg bg-[#1D4ED8] px-4 text-sm font-semibold text-white"
            >
              {t.token.newTokenButton}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!token) return null;

  // Full-screen blue "Your turn" view when called
  if (token.status === 'called') {
    return (
      <div className="flex min-h-screen flex-col items-center justify-between bg-[#1D4ED8] px-6 py-10 text-center text-white">
        <div className="w-full max-w-md">
          <OfflineBanner offline={offline} lastUpdated={lastUpdated} />
        </div>

        <div className="animate-your-turn my-auto max-w-md">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-white/15">
            <BellRing className="h-9 w-9 text-white" aria-hidden="true" />
          </div>
          <p className="mt-5 text-sm font-semibold uppercase tracking-widest text-blue-100">
            {token.service_name}
          </p>
          <div className="mt-2 text-[64px] font-extrabold leading-none tracking-tight tabular-nums">
            {token.number}
          </div>
          <h1 className="mt-4 text-3xl font-extrabold uppercase tracking-wide">
            YOUR TURN IS NOW!
          </h1>
          <p className="mt-2 text-2xl font-bold text-blue-100">
            Please reach {token.counter_name ?? 'your counter'}.
          </p>

          {calledRemainingSeconds !== null && (
            <div className="mt-5 inline-flex flex-col items-center rounded-2xl border border-white/25 bg-white/15 px-6 py-3">
              <span className="text-xs font-semibold uppercase tracking-wider text-blue-100">
                {calledRemainingSeconds === 0
                  ? 'Grace period expired — checking status…'
                  : 'Time remaining'}
              </span>
              <span className="mt-1 text-4xl font-extrabold tabular-nums text-white">
                {String(Math.floor(calledRemainingSeconds / 60)).padStart(2, '0')}:
                {String(calledRemainingSeconds % 60).padStart(2, '0')}
              </span>
              {calledRemainingSeconds > 0 && calledRemainingSeconds <= 30 && (
                <span className="mt-1 text-xs font-semibold text-amber-200">
                  Please arrive immediately before your token expires
                </span>
              )}
            </div>
          )}

          <div className="mt-6 flex justify-center">
            <button
              type="button"
              onClick={() => {
                unlockAudio();
                setRingtoneMuted((m) => !m);
              }}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-white/30 bg-white/15 px-5 text-sm font-semibold text-white hover:bg-white/25"
            >
              {ringtoneMuted ? (
                <>
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                  Replay alert tone
                </>
              ) : (
                <>
                  <VolumeX className="h-4 w-4" aria-hidden="true" />
                  Stop ringtone
                </>
              )}
            </button>
          </div>
        </div>

        <p className="text-xs text-blue-100">
          {t.token.yourTurnSubtitle(token.counter_name ?? 'Counter')}
        </p>
      </div>
    );
  }

  const isTerminal =
    token.status === 'completed' || token.status === 'no_show' || token.status === 'cancelled';
  const activeStep = stepIndexForStatus(token.status);

  return (
    <div className="min-h-screen bg-[#F8FAFC] px-4 py-5 pb-10">
      <div className="mx-auto max-w-md space-y-4">
        <header className="flex items-center justify-between gap-2">
          <div>
            <Link to="/join" className="text-sm font-bold text-[#0F172A]">
              {t.brandShort}
            </Link>
            <span className="ml-2 text-xs font-medium text-[#475569]">{t.branchName}</span>
          </div>
          <LanguageSwitcher />
        </header>

        <OfflineBanner offline={offline} lastUpdated={lastUpdated} />

        {/* Near turn alert */}
        {token.near_turn && token.status === 'waiting' && (
          <div
            role="status"
            className="flex items-start gap-3 rounded-xl border border-[#1D4ED8]/30 bg-[#DBEAFE] p-4 text-[#0F172A]"
          >
            <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
            <div>
              <div className="text-sm font-bold text-[#1D4ED8]">{t.token.nearTurnTitle}</div>
              <p className="text-xs text-[#0F172A]">{t.token.nearTurnBody}</p>
            </div>
          </div>
        )}

        {/* Main Token Card */}
        <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 text-center card-shadow sm:p-6">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#475569]">
            {t.token.yourToken}
          </p>
          <div className="mt-2 text-[56px] font-extrabold leading-none tracking-tight tabular-nums text-[#0F172A] sm:text-[64px]">
            {token.number}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <TokenStatusChip status={token.status} />
            {token.priority && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#DBEAFE] px-2.5 py-1 text-xs font-semibold text-[#1D4ED8]">
                <Accessibility className="h-3.5 w-3.5" aria-hidden="true" />
                Priority
              </span>
            )}
            {token.over_30_min && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#FEE2E2] px-2.5 py-1 text-xs font-semibold text-[#B91C1C]">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                30+ min
              </span>
            )}
          </div>

          <p className="mt-3 text-sm font-medium text-[#475569]">{token.service_name}</p>

          {/* Progress Stepper (for active or completed flow) */}
          {token.status !== 'cancelled' && token.status !== 'no_show' && (
            <div className="mt-5 grid grid-cols-5 gap-1">
              {t.token.steps.map((stepLabel, idx) => {
                const done = idx < activeStep;
                const current = idx === activeStep;
                return (
                  <div key={stepLabel} className="flex flex-col items-center gap-1">
                    <div
                      className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold ${
                        done
                          ? 'bg-[#15803D] text-white'
                          : current
                            ? 'bg-[#1D4ED8] text-white'
                            : 'bg-[#E2E8F0] text-[#475569]'
                      }`}
                    >
                      {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : idx + 1}
                    </div>
                    <span
                      className={`text-[10px] leading-tight ${
                        current ? 'font-bold text-[#1D4ED8]' : 'text-[#475569]'
                      }`}
                    >
                      {stepLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {token.status === 'waiting' && (
            <div className="mt-5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
              <div className="text-lg font-bold text-[#0F172A]">
                {token.counter_name
                  ? `${t.token.goTo}: ${token.counter_name}`
                  : t.token.waitingForCounter}
              </div>
              <div className="mt-1 text-base font-semibold tabular-nums text-[#1D4ED8]">
                {token.ahead_count} {t.token.aheadUnit} · {t.token.aboutWait(token.estimated_wait_minutes)}
              </div>
            </div>
          )}

          {token.status === 'serving' && (
            <div className="mt-5 rounded-xl border border-[#15803D]/30 bg-[#DCFCE7] p-4">
              <div className="text-base font-bold text-[#15803D]">
                {t.token.servingNow} ({token.counter_name})
              </div>
            </div>
          )}

          {isTerminal && (
            <div className="mt-5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
              {token.status === 'completed' && (
                <>
                  <CheckCircle2 className="mx-auto h-7 w-7 text-[#15803D]" aria-hidden="true" />
                  <p className="mt-2 font-semibold text-[#0F172A]">{t.token.completedTitle}</p>
                  <p className="mt-1 text-xs text-[#475569]">{t.token.completedBody}</p>
                </>
              )}
              {token.status === 'no_show' && (
                <>
                  <p className="font-semibold text-[#B45309]">{t.token.missedTitle}</p>
                  <p className="mt-1 text-xs text-[#475569]">
                    {token.no_show_reason === 'Grace period expired'
                      ? 'Your token was marked as No-Show because you did not arrive within the allowed time.'
                      : token.no_show_reason || t.token.missedBody}
                  </p>
                </>
              )}
              {token.status === 'cancelled' && (
                <>
                  <p className="font-semibold text-[#475569]">{t.token.cancelledTitle}</p>
                  <p className="mt-1 text-xs text-[#475569]">{t.token.cancelledBody}</p>
                </>
              )}
            </div>
          )}
        </section>

        {/* Smart Wait Time Prediction Card */}
        <WaitTimePrediction
          tokenId={token.id}
          tokenStatus={token.status}
          counterId={token.counter_id}
        />

        {token.status === 'waiting' && sponsoredAds.length > 0 && (
          <section aria-label={STRINGS.ads.sectionTitle} className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#1D4ED8]">
                {STRINGS.ads.sectionTitle}
              </p>
              <p className="text-[11px] font-medium text-[#94A3B8]">{STRINGS.ads.advertisement}</p>
            </div>
            {sponsoredAds.map((ad) => (
              <SponsoredAdCard
                key={ad.id}
                ad={ad}
                onOpen={handleAdClick}
                onVisibleImpression={(item) => void handleVisibleImpression(item)}
              />
            ))}
          </section>
        )}

        {/* In-App & Browser Push Notification Centre */}
        <NotificationCentre
          tokenId={token.id}
          tokenStatus={token.status}
          pollTrigger={token.events.length}
        />

        {/* Recommendation reason + switch counter option */}
        {token.status === 'waiting' && token.recommendation_reason && (
          <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
            <div className="flex items-start gap-2.5">
              <HelpCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
              <div className="flex-1">
                <h2 className="text-sm font-semibold text-[#0F172A]">{t.token.whyCounter}</h2>
                <p className="mt-1 text-sm text-[#475569]">{token.recommendation_reason}</p>
              </div>
            </div>

            {token.eligible_counters.length > 1 && (
              <div className="mt-3 border-t border-[#E2E8F0] pt-3">
                <button
                  type="button"
                  onClick={() => setShowCounterPicker((v) => !v)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-semibold text-[#1D4ED8] hover:underline"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
                  {showCounterPicker ? 'Hide options' : t.token.changeCounter}
                </button>

                {showCounterPicker && (
                  <div className="mt-2 space-y-2">
                    {token.eligible_counters.map((opt) => {
                      const isCurrent = opt.counter_id === token.counter_id;
                      return (
                        <button
                          key={opt.counter_id}
                          type="button"
                          disabled={isCurrent || switching}
                          onClick={() => handleSwitchCounter(opt.counter_id)}
                          className={`flex min-h-[44px] w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-sm ${
                            isCurrent
                              ? 'border-[#1D4ED8] bg-[#DBEAFE] font-semibold text-[#1D4ED8]'
                              : 'border-[#E2E8F0] bg-[#F8FAFC] hover:border-[#1D4ED8]'
                          }`}
                        >
                          <span>
                            {opt.counter_name} {isCurrent ? '(Current)' : ''}
                          </span>
                          <span className="text-xs tabular-nums text-[#475569]">
                            {opt.queue_length} waiting · ~{Math.round(opt.estimated_wait_minutes)} min
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Collapsible Activity Log */}
        {token.events.length > 0 && (
          <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
            <button
              type="button"
              onClick={() => setShowTimeline((v) => !v)}
              className="flex min-h-[36px] w-full items-center justify-between text-sm font-semibold text-[#0F172A]"
            >
              <span>
                {t.token.timelineTitle} ({token.events.length})
              </span>
              {showTimeline ? (
                <ChevronUp className="h-4 w-4 text-[#475569]" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 text-[#475569]" aria-hidden="true" />
              )}
            </button>
            {showTimeline && (
              <div className="mt-3 space-y-2 border-t border-[#E2E8F0] pt-3">
                {token.events.map((ev) => (
                  <div key={ev.id} className="flex items-start justify-between gap-2 text-xs">
                    <span className="text-[#475569]">{ev.reason ?? ev.type}</span>
                    <span className="shrink-0 tabular-nums text-[#475569]">
                      {new Date(ev.created_at + 'Z').toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Phone Ringtone Readiness + Browser notification opt-in */}
        {token.status === 'waiting' && (
          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={() => {
                unlockAudio();
                setAudioUnlocked(true);
                playMessageRingtone();
                triggerVibration([150]);
              }}
              className={`flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium card-shadow ${
                audioUnlocked
                  ? 'border-[#15803D]/30 bg-[#DCFCE7]/50 text-[#15803D]'
                  : 'border-[#1D4ED8]/30 bg-[#DBEAFE] text-[#1D4ED8]'
              }`}
            >
              <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              {audioUnlocked ? 'Ringtone ready (test)' : 'Tap to enable phone ringtone'}
            </button>

            {notifPermission === 'default' && (
              <button
                type="button"
                onClick={requestNotifications}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-4 py-2.5 text-sm font-medium text-[#0F172A] card-shadow hover:bg-[#F8FAFC]"
              >
                <Bell className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                {t.token.enableAlerts}
              </button>
            )}
          </div>
        )}

        {/* Cancel or Rejoin */}
        {token.status === 'waiting' && (
          <button
            type="button"
            onClick={() => setShowCancelModal(true)}
            className="flex h-12 w-full items-center justify-center rounded-lg border border-[#B91C1C]/40 bg-white px-4 text-sm font-semibold text-[#B91C1C] hover:bg-[#FEE2E2]/40"
          >
            {t.token.cancelButton}
          </button>
        )}

        {isTerminal && (
          <button
            type="button"
            onClick={() => navigate('/join')}
            className="flex h-12 w-full items-center justify-center rounded-lg bg-[#1D4ED8] px-4 text-base font-semibold text-white hover:bg-[#1E40AF]"
          >
            {t.token.newTokenButton}
          </button>
        )}
      </div>

      {/* Cancel confirmation dialog */}
      {showCancelModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-[#0F172A]">{t.token.cancelConfirmTitle}</h3>
            <p className="mt-1.5 text-sm text-[#475569]">{t.token.cancelConfirmBody}</p>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row-reverse">
              <button
                type="button"
                disabled={cancelling}
                onClick={handleCancel}
                className="flex h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-[#B91C1C] px-4 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60"
              >
                {cancelling && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {t.token.cancelConfirmAction}
              </button>
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="flex h-11 flex-1 items-center justify-center rounded-lg border border-[#E2E8F0] px-4 text-sm font-semibold text-[#0F172A]"
              >
                {t.token.keepWaiting}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
