import type { ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { Loader2, Lock, LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { AuthRole } from '../types';

export function ProtectedRoute({
  requiredRole,
  children,
}: {
  requiredRole: AuthRole;
  children: ReactNode;
}) {
  const { user, loading, hasRole, logout } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] text-[#475569]">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Loader2 className="h-5 w-5 animate-spin text-[#1D4ED8]" aria-hidden="true" />
          Checking session…
        </div>
      </div>
    );
  }

  if (!user) {
    const redirect = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/login?role=${requiredRole}&redirect=${redirect}`} replace />;
  }

  if (!hasRole(requiredRole)) {
    const redirect = encodeURIComponent(`${location.pathname}${location.search}`);
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] p-4">
        <div className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white p-6 text-center card-shadow">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#FEF3C7] text-[#B45309]">
            <Lock className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-[#0F172A]">Access restricted</h1>
          <p className="mt-2 text-sm text-[#475569]">
            You are signed in as <strong>{user.display_name}</strong> ({user.role}), which cannot
            open the <strong>{requiredRole}</strong> screen.
          </p>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row">
            <Link
              to={`/login?role=${requiredRole}&redirect=${redirect}`}
              onClick={() => logout()}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-semibold text-white hover:bg-[#1E40AF]"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Switch account
            </Link>
            <Link
              to="/"
              className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-lg border border-[#E2E8F0] px-4 text-sm font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
            >
              Back to home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
