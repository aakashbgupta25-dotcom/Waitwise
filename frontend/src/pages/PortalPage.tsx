import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  Copy,
  Edit2,
  LayoutDashboard,
  Lock,
  LogOut,
  Share2,
  Smartphone,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { QrCodeBox } from '../components/QrCodeBox';
import { useAuth } from '../context/AuthContext';
import { LanguageSwitcher, useLanguage } from '../context/LanguageContext';
import { useJoinUrl } from '../utils/joinUrl';

export function PortalPage() {
  const { user, logout, hasRole } = useAuth();
  const { t } = useLanguage();
  const { joinUrl, mode, setMode, isResolved, customOrigin, setCustomOrigin } = useJoinUrl();
  const [copied, setCopied] = useState(false);
  const [editingUrl, setEditingUrl] = useState(false);
  const [urlDraft, setUrlDraft] = useState(customOrigin);
  const staffUnlocked = Boolean(user);
  const staffDestination = hasRole('admin')
    ? '/admin'
    : hasRole('operator')
      ? '/operator'
      : hasRole('display')
        ? '/display'
        : '/login?redirect=%2Fadmin';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard restriction
    }
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: t.appName,
          text: `${t.branchName} — ${t.tagline}`,
          url: joinUrl,
        });
      } catch {
        // user cancelled share
      }
    } else {
      void handleCopy();
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] px-4 py-6 sm:px-6 sm:py-10 lg:px-8">
      <div className="mx-auto max-w-4xl">
        <header className="mb-6 flex flex-col justify-between gap-5 rounded-xl border border-[#E2E8F0] bg-white p-5 card-shadow sm:mb-8 sm:flex-row sm:items-center sm:p-6">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 rounded-full bg-[#DBEAFE] px-3 py-1 text-xs font-semibold text-[#1D4ED8]">
                {t.branchName}
              </span>
              <LanguageSwitcher />
              {user && (
                <span className="inline-flex items-center gap-2 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1 text-xs font-medium text-[#0F172A]">
                  Signed in: <strong>{user.display_name}</strong>
                  <button
                    type="button"
                    onClick={logout}
                    className="inline-flex items-center gap-1 font-semibold text-[#B91C1C] hover:underline"
                  >
                    <LogOut className="h-3 w-3" aria-hidden="true" />
                    Sign out
                  </button>
                </span>
              )}
            </div>
            <div className="mt-3 flex items-center gap-3">
              <BrandLogo size={48} />
              <div>
                <h1 className="text-2xl font-extrabold tracking-tight text-[#0F172A] sm:text-3xl">
                  {t.appName}
                </h1>
                <p className="text-sm text-[#475569] sm:text-base">{t.tagline}</p>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="flex items-center justify-between gap-4 sm:justify-start">
              <QrCodeBox url={joinUrl} size={88} />
              <div className="min-w-0 flex-1 sm:max-w-[215px]">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#475569]">
                    Scan to join
                  </p>
                  <div className="flex items-center gap-1">
                    <div
                      className="inline-flex rounded-md border border-[#E2E8F0] bg-white p-0.5 text-[10px] font-semibold"
                      role="group"
                      aria-label="QR code URL mode"
                    >
                      <button
                        type="button"
                        onClick={() => setMode('lan')}
                        className={`rounded px-1.5 py-0.5 ${
                          mode === 'lan'
                            ? 'bg-[#1D4ED8] text-white'
                            : 'text-[#475569] hover:text-[#0F172A]'
                        }`}
                      >
                        LAN
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('public')}
                        className={`rounded px-1.5 py-0.5 ${
                          mode === 'public'
                            ? 'bg-[#1D4ED8] text-white'
                            : 'text-[#475569] hover:text-[#0F172A]'
                        }`}
                      >
                        Public
                      </button>
                    </div>
                    {mode === 'public' && (
                      <button
                        type="button"
                        onClick={() => {
                          setUrlDraft(customOrigin);
                          setEditingUrl((v) => !v);
                        }}
                        className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#1D4ED8] hover:underline"
                      >
                        <Edit2 className="h-3 w-3" aria-hidden="true" />
                        URL
                      </button>
                    )}
                  </div>
                </div>
                <p className="mt-0.5 break-all text-xs text-[#475569]">{joinUrl}</p>
                {!isResolved && (
                  <p className="mt-0.5 text-[11px] text-[#B45309]">
                    {mode === 'lan'
                      ? 'LAN IP unavailable; switch to Public or check Wi-Fi'
                      : 'Click URL to set your Vercel URL'}
                  </p>
                )}
                <div className="mt-2 flex gap-1.5">
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-semibold text-[#0F172A] hover:border-[#1D4ED8]"
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={handleShare}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-semibold text-[#1D4ED8] hover:border-[#1D4ED8]"
                  >
                    <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Share
                  </button>
                </div>
              </div>
            </div>
            {editingUrl && (
              <div className="flex items-center gap-1.5 border-t border-[#E2E8F0] pt-2">
                <input
                  type="url"
                  value={urlDraft}
                  onChange={(e) => setUrlDraft(e.target.value)}
                  placeholder="https://your-url.ngrok.io"
                  className="min-h-[34px] flex-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs focus:border-[#1D4ED8] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setCustomOrigin(urlDraft);
                    setEditingUrl(false);
                  }}
                  className="min-h-[34px] rounded-lg bg-[#1D4ED8] px-2.5 text-xs font-semibold text-white"
                >
                  Save
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Only two entry points: Customer and Unified Operations Portal */}
        <div className="grid gap-4 sm:grid-cols-2 sm:gap-5">
          <Link
            to="/join"
            className="group flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-white p-5 card-shadow hover:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] sm:p-6"
          >
            <div>
              <div className="flex items-center justify-between">
                <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-[#DBEAFE] text-[#1D4ED8]">
                  <Smartphone className="h-6 w-6" aria-hidden="true" />
                </div>
                <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1 text-xs font-medium text-[#475569]">
                  Mobile · No login
                </span>
              </div>
              <h2 className="mt-4 text-xl font-bold text-[#0F172A] group-hover:text-[#1D4ED8] sm:mt-5 sm:text-2xl">
                Customer
              </h2>
              <p className="mt-1.5 text-sm text-[#475569]">
                Pick a service, receive a digital token, and track live counter and wait updates.
              </p>
            </div>
            <div className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-[#1D4ED8] sm:mt-6">
              Join queue
              <ArrowRight
                className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </div>
          </Link>

          <Link
            to={staffDestination}
            className="group flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-white p-5 card-shadow hover:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] sm:p-6"
          >
            <div>
              <div className="flex items-center justify-between">
                <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-[#DBEAFE] text-[#1D4ED8]">
                  <LayoutDashboard className="h-6 w-6" aria-hidden="true" />
                </div>
                <span className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1 text-xs font-medium text-[#475569]">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  Staff Sign In
                </span>
              </div>
              <h2 className="mt-4 text-xl font-bold text-[#0F172A] group-hover:text-[#1D4ED8] sm:mt-5 sm:text-2xl">
                Operations Portal
              </h2>
              <p className="mt-1.5 text-sm text-[#475569]">
                All-in-one workspace: Admin Dashboard, Operator Console, TV Display, Forecast & Simulation.
              </p>
            </div>
            <div className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-[#1D4ED8] sm:mt-6">
              {staffUnlocked ? 'Open workspace' : 'Sign in to open'}
              <ArrowRight
                className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </div>
          </Link>
        </div>
      </div>
    </div>
  );
}
