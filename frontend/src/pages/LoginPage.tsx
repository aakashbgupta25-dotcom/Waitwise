import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff, Loader2 } from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import type { ToastMessage } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { STRINGS } from '../i18n/en';

export function LoginPage({
  onToast,
}: {
  onToast: (msg: string, tone?: ToastMessage['tone']) => void;
}) {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, login } = useAuth();

  const redirectParam = searchParams.get('redirect') || '/admin';

  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    if (user.allowed_roles.includes('admin')) {
      navigate(redirectParam, { replace: true });
    } else if (user.role === 'bank_manager') {
      navigate('/bank/advertisements', { replace: true });
    } else if (user.role === 'operator') {
      navigate('/operator', { replace: true });
    } else {
      navigate('/display', { replace: true });
    }
  }, [user, redirectParam, navigate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    setSubmitting(true);
    setError(null);
    try {
      const signedIn = await login(username.trim(), password);
      onToast(`Signed in as ${signedIn.display_name}`, 'success');
      if (signedIn.allowed_roles.includes('admin')) {
        navigate(redirectParam, { replace: true });
      } else if (signedIn.role === 'bank_manager') {
        navigate('/bank/advertisements', { replace: true });
      } else if (signedIn.role === 'operator') {
        navigate('/operator', { replace: true });
      } else {
        navigate('/display', { replace: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid credentials');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-md">
        <Link
          to="/"
          className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-[#475569] hover:text-[#0F172A]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to {STRINGS.appName}
        </Link>

        <div className="mt-4 rounded-xl border border-[#E2E8F0] bg-white p-6 card-shadow sm:p-8">
          <div className="flex items-center gap-3">
            <BrandLogo size={46} />
            <div>
              <h1 className="text-xl font-bold text-[#0F172A]">Operations Portal Sign In</h1>
              <p className="text-xs text-[#475569]">
                Admin Dashboard · Operator Console · TV Display
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-[#B91C1C]/30 bg-[#FEE2E2]/50 px-3.5 py-2.5 text-sm font-medium text-[#B91C1C]"
              >
                {error}
              </div>
            )}

            <div>
              <label htmlFor="login-username" className="block text-xs font-semibold text-[#475569]">
                Username
              </label>
              <input
                id="login-username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="mt-1 min-h-[44px] w-full rounded-lg border border-[#E2E8F0] px-3 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-xs font-semibold text-[#475569]">
                Password
              </label>
              <div className="relative mt-1">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  required
                  className="min-h-[44px] w-full rounded-lg border border-[#E2E8F0] pr-11 pl-3 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-[#475569] hover:text-[#0F172A]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || !username.trim() || !password}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] text-base font-semibold text-white hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:bg-[#94A3B8]"
            >
              {submitting && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
              Sign in to Operations Portal
            </button>
          </form>

          <div className="mt-6 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
            <p className="text-xs font-semibold text-[#475569]">Demo staff login:</p>
            <button
              type="button"
              onClick={() => {
                setUsername('admin');
                setPassword('admin123');
                setError(null);
              }}
              className="mt-2 flex w-full items-center justify-between rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-left text-xs hover:border-[#1D4ED8]"
            >
              <span className="font-semibold text-[#0F172A]">Operations Portal (All 3 views)</span>
              <span className="font-mono text-[#475569]">admin / admin123</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setUsername('bank_civic');
                setPassword('bank123');
                setError(null);
              }}
              className="mt-2 flex w-full items-center justify-between rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-left text-xs hover:border-[#1D4ED8]"
            >
              <span className="font-semibold text-[#0F172A]">Bank Manager (Civic Central Bank)</span>
              <span className="font-mono text-[#475569]">bank_civic / bank123</span>
            </button>
          </div>

          <p className="mt-4 text-center text-xs text-[#475569]">
            Customers do not need to sign in —{' '}
            <Link to="/join" className="font-semibold text-[#1D4ED8] hover:underline">
              open Customer Join
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
