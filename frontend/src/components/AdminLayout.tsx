import { useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  BarChart3,
  Clock3,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Monitor,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { STRINGS } from '../i18n/en';
import type { AuthRole } from '../types';
import { BrandLogo } from './BrandLogo';

const STAFF_NAV_LINKS: Array<{
  to: string;
  label: string;
  shortLabel: string;
  icon: typeof LayoutDashboard;
  requiredRole: AuthRole;
}> = [
  { to: '/admin', label: STRINGS.admin.liveDashboard, shortLabel: 'Dashboard', icon: LayoutDashboard, requiredRole: 'admin' },
  { to: '/operator', label: STRINGS.operator.title, shortLabel: 'Operator', icon: SlidersHorizontal, requiredRole: 'operator' },
  { to: '/display', label: 'TV Display', shortLabel: 'TV Board', icon: Monitor, requiredRole: 'display' },
  { to: '/admin/forecast', label: STRINGS.admin.crowdForecast, shortLabel: 'Forecast', icon: BarChart3, requiredRole: 'admin' },
  { to: '/admin/simulation', label: STRINGS.admin.simulation, shortLabel: 'Simulate', icon: FlaskConical, requiredRole: 'admin' },
  { to: '/admin/settings', label: STRINGS.admin.settings, shortLabel: 'Settings', icon: Settings, requiredRole: 'admin' },
  { to: '/admin/advertisements', label: STRINGS.admin.advertisements, shortLabel: 'Ads', icon: Megaphone, requiredRole: 'admin' },
  { to: '/bank/advertisements', label: 'Bank Ads & Billing', shortLabel: 'Bank Ads', icon: Megaphone, requiredRole: 'bank_manager' },
];

const MOBILE_PRIMARY_ROUTES = ['/admin', '/operator', '/display'];

export function AdminLayout({
  children,
  onResetDemo,
  resetting = false,
}: {
  children: ReactNode;
  onResetDemo?: () => void;
  resetting?: boolean;
}) {
  const location = useLocation();
  const { user, logout, hasRole } = useAuth();
  const [moreOpen, setMoreOpen] = useState(false);

  const visibleLinks = STAFF_NAV_LINKS.filter((l) => hasRole(l.requiredRole));
  const primaryMobileLinks = visibleLinks.filter((l) => MOBILE_PRIMARY_ROUTES.includes(l.to));
  const secondaryMobileLinks = visibleLinks.filter((l) => !MOBILE_PRIMARY_ROUTES.includes(l.to));
  const isSecondaryActive = secondaryMobileLinks.some((l) => l.to === location.pathname);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] lg:flex">
      {/* Mobile sticky top header */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-[#E2E8F0] bg-white/95 px-4 py-3 backdrop-blur lg:hidden">
        <Link to="/" className="flex items-center gap-2.5">
          <BrandLogo size={34} />
          <div>
            <div className="text-sm font-bold leading-tight text-[#0F172A]">{STRINGS.appName}</div>
            <div className="text-[11px] text-[#475569]">{STRINGS.branchName}</div>
          </div>
        </Link>

        <div className="flex items-center gap-2">
          {onResetDemo && (
            <button
              type="button"
              onClick={onResetDemo}
              disabled={resetting}
              aria-label={STRINGS.admin.resetDemo}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-[#475569]"
            >
              <RotateCcw className={`h-3.5 w-3.5 ${resetting ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span className="hidden xs:inline">Reset</span>
            </button>
          )}
          <button
            type="button"
            onClick={logout}
            aria-label="Sign out"
            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs font-semibold text-[#B91C1C]"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </header>

      {/* Desktop Left Sidebar (240px) */}
      <aside className="hidden border-r border-[#E2E8F0] bg-white lg:flex lg:w-[240px] lg:shrink-0 lg:flex-col">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-4">
          <Link to="/" className="flex items-center gap-2.5">
            <BrandLogo size={38} />
            <div>
              <div className="text-sm font-bold leading-tight text-[#0F172A]">
                {STRINGS.appName}
              </div>
              <div className="text-xs text-[#475569]">{STRINGS.branchName}</div>
            </div>
          </Link>
        </div>

        <nav className="flex flex-1 flex-col gap-1 px-3 py-4">
          {visibleLinks.map((item) => {
            const active = location.pathname === item.to;
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`inline-flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${
                  active
                    ? 'bg-[#DBEAFE] text-[#1D4ED8] font-semibold'
                    : 'text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="space-y-2.5 border-t border-[#E2E8F0] p-4">
          {onResetDemo && (
            <button
              type="button"
              onClick={onResetDemo}
              disabled={resetting}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm font-medium text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A] disabled:opacity-50"
            >
              <RotateCcw className={`h-4 w-4 ${resetting ? 'animate-spin' : ''}`} aria-hidden="true" />
              {STRINGS.admin.resetDemo}
            </button>
          )}
          <div className="flex items-center justify-between gap-2 text-xs text-[#475569]">
            <span className="truncate font-medium text-[#0F172A]">
              {user?.display_name ?? 'Staff'}
            </span>
            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1 font-semibold text-[#B91C1C] hover:underline"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign out
            </button>
          </div>
          <p className="flex items-center gap-1.5 text-xs text-[#475569]">
            <Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Live 3s polling
          </p>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-4 pb-24 sm:p-6 sm:pb-24 lg:p-8 lg:pb-8">{children}</main>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Operations navigation"
        className={`fixed inset-x-0 bottom-0 z-30 grid border-t border-[#E2E8F0] bg-white/95 backdrop-blur lg:hidden ${
          secondaryMobileLinks.length > 0
            ? 'grid-cols-4'
            : primaryMobileLinks.length === 2
              ? 'grid-cols-2'
              : 'grid-cols-1'
        }`}
      >
        {primaryMobileLinks.map((item) => {
          const active = location.pathname === item.to;
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setMoreOpen(false)}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
                active ? 'text-[#1D4ED8]' : 'text-[#475569]'
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span>{item.shortLabel}</span>
            </Link>
          );
        })}
        {secondaryMobileLinks.length > 0 && (
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            className={`flex min-h-[56px] flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
              isSecondaryActive || moreOpen ? 'text-[#1D4ED8]' : 'text-[#475569]'
            }`}
          >
            {moreOpen ? (
              <X className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Menu className="h-5 w-5" aria-hidden="true" />
            )}
            <span>More</span>
          </button>
        )}
      </nav>

      {/* Mobile More Sheet */}
      {moreOpen && (
        <div
          className="fixed inset-0 z-20 bg-slate-900/40 lg:hidden"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="fixed inset-x-0 bottom-[57px] rounded-t-2xl border-t border-[#E2E8F0] bg-white p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-xs font-bold uppercase tracking-wider text-[#475569]">
                Analytics & Config
              </span>
              <span className="text-xs text-[#475569]">{user?.display_name ?? 'Staff'}</span>
            </div>
            <div className="grid grid-cols-1 gap-2">
              {secondaryMobileLinks.map((item) => {
                const active = location.pathname === item.to;
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMoreOpen(false)}
                    className={`flex min-h-[48px] items-center gap-3 rounded-xl border px-4 text-sm font-semibold ${
                      active
                        ? 'border-[#1D4ED8] bg-[#DBEAFE] text-[#1D4ED8]'
                        : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {item.label}
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
