import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Maximize2, Megaphone, Minimize2, Volume2, VolumeX } from 'lucide-react';
import { api, usePolling } from '../api/client';
import { AdminLayout } from '../components/AdminLayout';
import { BrandLogo } from '../components/BrandLogo';
import { CrowdBadge } from '../components/CrowdBadge';
import { OfflineBanner } from '../components/OfflineBanner';
import { QrCodeBox } from '../components/QrCodeBox';
import { STRINGS } from '../i18n/en';
import type { DisplayData } from '../types';
import { useJoinUrl } from '../utils/joinUrl';
import { announceToken, stopAnnouncements, unlockAudio } from '../utils/sound';

export function DisplayPage() {
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [fullscreenTv, setFullscreenTv] = useState(false);
  const [callingFlash, setCallingFlash] = useState(false);
  const [nowClock, setNowClock] = useState(() => new Date());
  const lastCallKeyRef = useRef<string | null>(null);

  const fetchDisplay = useCallback(() => api.getDisplay(), []);
  const { data, offline, lastUpdated } = usePolling<DisplayData>(fetchDisplay, 3000);

  useEffect(() => {
    const t = window.setInterval(() => setNowClock(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);

  // Unlock browser audio on first pointer interaction on the TV page
  useEffect(() => {
    const handleUnlock = () => unlockAudio();
    window.addEventListener('pointerdown', handleUnlock, { once: true });
    return () => window.removeEventListener('pointerdown', handleUnlock);
  }, []);

  // Chime + Voice Callout whenever a new token is called or recalled
  useEffect(() => {
    const hero = data?.now_calling;
    if (!hero) return;
    const callKey = `${hero.id}-${hero.called_at ?? ''}`;
    if (lastCallKeyRef.current !== null && lastCallKeyRef.current !== callKey) {
      setCallingFlash(true);
      const timer = window.setTimeout(() => setCallingFlash(false), 4000);
      if (soundEnabled) {
        announceToken(hero.number, hero.counter_name ?? 'Counter');
      }
      lastCallKeyRef.current = callKey;
      return () => window.clearTimeout(timer);
    }
    lastCallKeyRef.current = callKey;
  }, [data?.now_calling, soundEnabled]);

  const { joinUrl, mode, setMode } = useJoinUrl();
  const hero = data?.now_calling;

  const handleCallAgain = () => {
    unlockAudio();
    if (!soundEnabled) setSoundEnabled(true);
    if (hero) {
      announceToken(hero.number, hero.counter_name ?? 'Counter');
    } else {
      announceToken('D-014', 'C3');
    }
  };

  const board = (
    <div
      className={`flex flex-col justify-between bg-[#0B1220] p-6 text-white ${
        fullscreenTv
          ? 'fixed inset-0 z-50 min-h-screen lg:p-8'
          : 'min-h-[calc(100vh-4rem)] rounded-2xl lg:p-7'
      }`}
    >
      {/* Top Header */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-4">
          <BrandLogo size={46} />
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{STRINGS.appName}</h1>
            <p className="text-sm text-slate-400">{data?.branch_name ?? STRINGS.branchName}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {data && <CrowdBadge level={data.crowd_level} dark />}
          <button
            type="button"
            onClick={() => {
              unlockAudio();
              const next = !soundEnabled;
              setSoundEnabled(next);
              if (!next) {
                stopAnnouncements();
              } else if (hero) {
                announceToken(hero.number, hero.counter_name ?? 'Counter');
              }
            }}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 text-sm font-medium text-slate-200 hover:bg-slate-800"
          >
            {soundEnabled ? (
              <Volume2 className="h-4 w-4 text-blue-400" aria-hidden="true" />
            ) : (
              <VolumeX className="h-4 w-4 text-slate-400" aria-hidden="true" />
            )}
            {soundEnabled ? 'Voice on' : 'Muted'}
          </button>
          <button
            type="button"
            onClick={handleCallAgain}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-blue-500/40 bg-[#1D4ED8]/25 px-3.5 text-sm font-semibold text-blue-200 hover:bg-[#1D4ED8]/40"
          >
            <Megaphone className="h-4 w-4 text-blue-300" aria-hidden="true" />
            Announce
          </button>
          <button
            type="button"
            onClick={() => setFullscreenTv((v) => !v)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 text-sm font-medium text-slate-200 hover:bg-slate-800"
          >
            {fullscreenTv ? (
              <>
                <Minimize2 className="h-4 w-4 text-blue-400" aria-hidden="true" />
                Exit TV view
              </>
            ) : (
              <>
                <Maximize2 className="h-4 w-4 text-blue-400" aria-hidden="true" />
                Fullscreen TV
              </>
            )}
          </button>
          <div className="text-right font-semibold tabular-nums text-slate-200 text-xl">
            {nowClock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </div>
        </div>
      </header>

      <OfflineBanner offline={offline} lastUpdated={lastUpdated} />

      {/* Main NOW CALLING Hero */}
      <section
        className={`my-4 flex flex-1 flex-col items-center justify-center rounded-2xl border p-6 text-center shadow-2xl transition-colors ${
          callingFlash
            ? 'border-blue-400 bg-gradient-to-br from-[#1D4ED8]/40 to-[#0F1B33]'
            : 'border-slate-800 bg-gradient-to-br from-slate-900 to-[#0F1B33]'
        }`}
      >
        <span
          className={`rounded-full px-4 py-1.5 text-sm font-bold uppercase tracking-[0.2em] ${
            callingFlash
              ? 'animate-your-turn bg-[#1D4ED8] text-white'
              : 'bg-[#1D4ED8]/25 text-blue-300'
          }`}
        >
          {STRINGS.display.nowCalling}
        </span>

        {hero ? (
          <div className="mt-4 flex flex-col items-center justify-center gap-3 sm:flex-row sm:flex-wrap sm:gap-6 lg:gap-10">
            <span className="text-5xl font-extrabold leading-none tracking-tight tabular-nums text-white sm:text-8xl lg:text-[112px]">
              {hero.number}
            </span>
            <ArrowRight
              className="h-8 w-8 rotate-90 text-blue-400 sm:h-10 sm:w-10 sm:rotate-0 lg:h-14 lg:w-14"
              aria-hidden="true"
            />
            <span className="text-4xl font-extrabold leading-none tracking-tight text-blue-300 sm:text-6xl lg:text-[84px]">
              {hero.counter_name}
            </span>
          </div>
        ) : (
          <p className="mt-6 text-3xl font-semibold text-slate-300">{STRINGS.display.standby}</p>
        )}

        {hero && (
          <p className="mt-4 text-xl font-medium text-slate-300">{hero.service_name}</p>
        )}
      </section>

      {/* Counter Grid + QR Footer */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:col-span-9">
          {(data?.counters ?? []).map((ctr) => {
            const isPaused = ctr.status === 'paused';
            const isClosed = ctr.status === 'closed';
            return (
              <div
                key={ctr.id}
                className={`flex flex-col justify-between rounded-xl border p-4 ${
                  isClosed
                    ? 'border-slate-800/80 bg-slate-900/40 opacity-60'
                    : isPaused
                      ? 'border-amber-700/50 bg-slate-900/80'
                      : 'border-slate-800 bg-slate-900'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-lg font-bold text-slate-200">{ctr.name}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                      ctr.status === 'open'
                        ? 'bg-emerald-950 text-emerald-300'
                        : ctr.status === 'paused'
                          ? 'bg-amber-950 text-amber-300'
                          : 'bg-red-950 text-red-300'
                    }`}
                  >
                    {ctr.status.toUpperCase()}
                  </span>
                </div>

                <div className="my-3 text-4xl font-extrabold tabular-nums text-white">
                  {ctr.current_token ? ctr.current_token.number : '—'}
                </div>

                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>{ctr.current_token ? ctr.current_token.service_name : 'Available'}</span>
                  <span className="tabular-nums">{ctr.queue_length} waiting</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* QR Code Box */}
        <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900 p-4 lg:col-span-3">
          <div className="min-w-0">
            <p className="text-base font-bold text-white">{STRINGS.display.scanToJoin}</p>
            <p className="mt-1 text-xs text-slate-400">{STRINGS.display.privacyNote}</p>
            <div className="mt-2 inline-flex rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[10px] font-semibold">
              <button
                type="button"
                onClick={() => setMode('lan')}
                className={`rounded px-2 py-0.5 ${
                  mode === 'lan' ? 'bg-[#1D4ED8] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                LAN
              </button>
              <button
                type="button"
                onClick={() => setMode('public')}
                className={`rounded px-2 py-0.5 ${
                  mode === 'public' ? 'bg-[#1D4ED8] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                Public
              </button>
            </div>
          </div>
          <QrCodeBox url={joinUrl} size={96} dark />
        </div>
      </div>
    </div>
  );

  if (fullscreenTv) {
    return board;
  }

  return <AdminLayout>{board}</AdminLayout>;
}
