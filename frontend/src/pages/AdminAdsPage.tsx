import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Eye,
  Megaphone,
  MousePointerClick,
  Pencil,
  Plus,
  RotateCw,
  Trash2,
  TrendingUp,
  X,
  XCircle,
} from 'lucide-react';
import { api, usePolling } from '../api/client';
import { AdminBillingPanel } from '../components/AdminBillingPanel';
import { AdminLayout } from '../components/AdminLayout';
import type { ToastMessage } from '../components/Toast';
import { STRINGS } from '../i18n/en';
import type {
  AdAnalytics,
  AdCategory,
  AdStatus,
  Advertisement,
  AdvertisementInput,
  AdvertisementUpdateInput,
  ServiceItem,
} from '../types';

interface AdFormState {
  title: string;
  description: string;
  image_url: string;
  destination_url: string;
  category: AdCategory;
  start_date: string;
  end_date: string;
  status: AdStatus;
  target_branch: string;
  target_service: string;
}

const inputClass =
  'min-h-[44px] w-full rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none';
const labelClass = 'block text-xs font-semibold text-[#475569]';

function toISOInput(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDaysInput(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return toISOInput(date);
}

function emptyForm(): AdFormState {
  return {
    title: '',
    description: '',
    image_url: '',
    destination_url: '',
    category: 'savings',
    start_date: toISOInput(new Date()),
    end_date: addDaysInput(30),
    status: 'inactive',
    target_branch: '',
    target_service: '',
  };
}

function formFromAdvertisement(ad: Advertisement): AdFormState {
  return {
    title: ad.title,
    description: ad.description,
    image_url: ad.image_url ?? '',
    destination_url: ad.destination_url,
    category: ad.category,
    start_date: ad.start_date.slice(0, 10),
    end_date: ad.end_date.slice(0, 10),
    status: ad.status,
    target_branch: ad.target_branch ?? '',
    target_service: ad.target_service ?? '',
  };
}

function toPayload(form: AdFormState): AdvertisementInput {
  return {
    title: form.title.trim(),
    description: form.description.trim(),
    image_url: form.image_url.trim() || null,
    destination_url: form.destination_url.trim(),
    category: form.category,
    start_date: form.start_date,
    end_date: form.end_date,
    status: form.status,
    target_branch: form.target_branch.trim() || null,
    target_service: form.target_service || null,
  };
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function validateForm(form: AdFormState): string | null {
  if (form.title.trim().length < 3 || form.description.trim().length < 10) {
    return STRINGS.admin.adValidationRequired;
  }
  if (!isHttpUrl(form.destination_url)) return STRINGS.admin.adValidationUrl;
  if (form.image_url.trim() && !isHttpUrl(form.image_url)) return STRINGS.admin.adValidationUrl;
  if (!form.start_date || !form.end_date || form.end_date < form.start_date) {
    return STRINGS.admin.adValidationDates;
  }
  return null;
}

function AdFormModal({
  open,
  editing,
  services,
  saving,
  onClose,
  onSubmit,
}: {
  open: boolean;
  editing: Advertisement | null;
  services: ServiceItem[];
  saving: boolean;
  onClose: () => void;
  onSubmit: (form: AdFormState) => void;
}) {
  const [form, setForm] = useState<AdFormState>(() =>
    editing ? formFromAdvertisement(editing) : emptyForm()
  );

  if (!open) return null;

  const update = <K extends keyof AdFormState,>(key: K, value: AdFormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
    >
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#0F172A]">
              {editing ? STRINGS.admin.adEdit : STRINGS.admin.adCreate}
            </h2>
            <p className="mt-1 text-xs text-[#475569]">
              Campaigns are visible on the customer token-status page when active and in schedule.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={STRINGS.admin.adCancel}
            className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-[#475569] hover:bg-[#F8FAFC]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form
          className="mt-5 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit(form);
          }}
        >
          <div className="grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <label className={labelClass} htmlFor="ad-title">
                {STRINGS.admin.adTitle}
              </label>
              <input
                id="ad-title"
                value={form.title}
                onChange={(event) => update('title', event.target.value)}
                maxLength={120}
                className={`${inputClass} mt-1.5`}
                required
              />
            </div>

            <div className="md:col-span-2">
              <label className={labelClass} htmlFor="ad-description">
                {STRINGS.admin.adDescription}
              </label>
              <textarea
                id="ad-description"
                value={form.description}
                onChange={(event) => update('description', event.target.value)}
                rows={3}
                maxLength={500}
                className={`${inputClass} mt-1.5 resize-none`}
                required
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="ad-category">
                {STRINGS.admin.adCategory}
              </label>
              <select
                id="ad-category"
                value={form.category}
                onChange={(event) => update('category', event.target.value as AdCategory)}
                className={`${inputClass} mt-1.5`}
              >
                {(Object.keys(STRINGS.ads.categoryLabels) as AdCategory[]).map((category) => (
                  <option key={category} value={category}>
                    {STRINGS.ads.categoryLabels[category]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={labelClass} htmlFor="ad-status">
                {STRINGS.admin.adStatus}
              </label>
              <select
                id="ad-status"
                value={form.status}
                onChange={(event) => update('status', event.target.value as AdStatus)}
                className={`${inputClass} mt-1.5`}
              >
                <option value="inactive">Inactive</option>
                <option value="active">Active</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <label className={labelClass} htmlFor="ad-destination">
                {STRINGS.admin.adDestinationUrl}
              </label>
              <input
                id="ad-destination"
                type="url"
                value={form.destination_url}
                onChange={(event) => update('destination_url', event.target.value)}
                placeholder="https://"
                className={`${inputClass} mt-1.5`}
                required
              />
              <p className="mt-1 text-[11px] text-[#64748B]">{STRINGS.admin.adValidationUrl}</p>
            </div>

            <div>
              <label className={labelClass} htmlFor="ad-start">
                {STRINGS.admin.adStartDate}
              </label>
              <input
                id="ad-start"
                type="date"
                value={form.start_date}
                onChange={(event) => update('start_date', event.target.value)}
                className={`${inputClass} mt-1.5`}
                required
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="ad-end">
                {STRINGS.admin.adEndDate}
              </label>
              <input
                id="ad-end"
                type="date"
                value={form.end_date}
                onChange={(event) => update('end_date', event.target.value)}
                className={`${inputClass} mt-1.5`}
                required
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="ad-branch">
                {STRINGS.admin.adTargetBranch}
              </label>
              <input
                id="ad-branch"
                value={form.target_branch}
                onChange={(event) => update('target_branch', event.target.value)}
                placeholder="Civic Central Branch"
                className={`${inputClass} mt-1.5`}
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="ad-service">
                {STRINGS.admin.adTargetService}
              </label>
              <select
                id="ad-service"
                value={form.target_service}
                onChange={(event) => update('target_service', event.target.value)}
                className={`${inputClass} mt-1.5`}
              >
                <option value="">All services</option>
                {services.map((service) => (
                  <option key={service.id} value={service.code}>
                    {service.code} — {service.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className={labelClass} htmlFor="ad-image">
                {STRINGS.admin.adImageUrl}
              </label>
              <input
                id="ad-image"
                type="url"
                value={form.image_url}
                onChange={(event) => update('image_url', event.target.value)}
                placeholder="https://image-url.jpg (optional)"
                className={`${inputClass} mt-1.5`}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-[#E2E8F0] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#E2E8F0] bg-white px-4 text-sm font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
            >
              {STRINGS.admin.adCancel}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-60"
            >
              {saving && <RotateCw className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {STRINGS.admin.adSave}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AdAnalyticsSummary({ analytics, loading, error }: {
  analytics: AdAnalytics | null;
  loading: boolean;
  error: string | null;
}) {
  if (loading) {
    return <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 text-sm text-[#475569] card-shadow">Loading advertisement analytics…</div>;
  }
  if (error) {
    return (
      <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#B91C1C] card-shadow">
        {error}
      </div>
    );
  }
  if (!analytics) {
    return (
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 text-sm text-[#475569] card-shadow">
        No advertisement analytics available.
      </div>
    );
  }

  const { overview, campaigns } = analytics;

  return (
    <section className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#475569]">
            <Megaphone className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            Campaigns
          </div>
          <div className="mt-2 text-2xl font-extrabold tabular-nums text-[#0F172A]">
            {overview.total_advertisements}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            {overview.active_advertisements} active
          </div>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#475569]">
            <Eye className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            Impressions
          </div>
          <div className="mt-2 text-2xl font-extrabold tabular-nums text-[#0F172A]">
            {overview.total_impressions}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">Deduplicated views</div>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#475569]">
            <MousePointerClick className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            Clicks
          </div>
          <div className="mt-2 text-2xl font-extrabold tabular-nums text-[#0F172A]">
            {overview.total_clicks}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">Recorded destination visits</div>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#475569]">
            <TrendingUp className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            Overall CTR
          </div>
          <div className="mt-2 text-2xl font-extrabold tabular-nums text-[#0F172A]">
            {overview.overall_ctr.toFixed(2)}%
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">Clicks / impressions × 100</div>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#475569]">
            <ArrowUpRight className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            Active campaigns
          </div>
          <div className="mt-2 text-2xl font-extrabold tabular-nums text-[#0F172A]">
            {overview.active_advertisements}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">Active status</div>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white card-shadow">
        <table className="w-full min-w-[760px] text-left text-xs">
          <thead className="bg-[#F8FAFC] text-[11px] uppercase tracking-wider text-[#475569]">
            <tr>
              <th className="px-4 py-3 font-semibold">Campaign</th>
              <th className="px-4 py-3 font-semibold">Category</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold">Schedule</th>
              <th className="px-4 py-3 text-right font-semibold">Impressions</th>
              <th className="px-4 py-3 text-right font-semibold">Clicks</th>
              <th className="px-4 py-3 text-right font-semibold">CTR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {campaigns.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-[#475569]">
                  {STRINGS.admin.adNoCampaigns}
                </td>
              </tr>
            ) : (
              campaigns.map((campaign) => (
                <tr key={campaign.id}>
                  <td className="max-w-[280px] px-4 py-3">
                    <div className="font-semibold text-[#0F172A]">{campaign.title}</div>
                    <div className="mt-0.5 text-[11px] text-[#64748B]">
                      {campaign.target_branch ?? 'All branches'}
                      {campaign.target_service ? ` · ${campaign.target_service}` : ' · All services'}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-[#475569]">{STRINGS.ads.categoryLabels[campaign.category]}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-1 text-[11px] font-semibold ${
                        campaign.status === 'active'
                          ? 'bg-[#DCFCE7] text-[#15803D]'
                          : 'bg-[#F1F5F9] text-[#475569]'
                      }`}
                    >
                      {campaign.status === 'active' ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-[#475569]">
                    {campaign.start_date} → {campaign.end_date}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-[#0F172A]">{campaign.impressions}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-[#0F172A]">{campaign.clicks}</td>
                  <td className="px-4 py-3 text-right tabular-nums font-semibold text-[#1D4ED8]">
                    {campaign.ctr.toFixed(2)}%
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <p className="text-[11px] leading-relaxed text-[#64748B]">
        CTR = total clicks / total impressions × 100. Impression and click events are deduplicated by
        client session keys. Active status alone does not guarantee customer eligibility; the campaign
        must also be within its start/end dates. No advertising revenue or payment data is collected
        or estimated.
      </p>
    </section>
  );
}

export function AdminAdsPage({
  onToast,
}: {
  onToast: (msg: string, tone?: ToastMessage['tone']) => void;
}) {
  const [activeTab, setActiveTab] = useState<'campaigns' | 'billing'>('campaigns');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Advertisement | null>(null);
  const [deleting, setDeleting] = useState<Advertisement | null>(null);
  const [rejecting, setRejecting] = useState<Advertisement | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [services, setServices] = useState<ServiceItem[]>([]);

  const fetchAds = useCallback(() => api.getAdvertisements(), []);
  const { data: ads, loading, error, offline, refresh } = usePolling<Advertisement[]>(
    fetchAds,
    15000
  );

  const fetchAnalytics = useCallback(() => api.getAdAnalytics(), []);
  const {
    data: analytics,
    loading: analyticsLoading,
    error: analyticsError,
    refresh: refreshAnalytics,
  } = usePolling<AdAnalytics>(fetchAnalytics, 15000);

  useEffect(() => {
    let active = true;
    api
      .getServices()
      .then((items) => {
        if (active) setServices(items);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (ad: Advertisement) => {
    setEditing(ad);
    setFormOpen(true);
  };

  const handleSubmit = async (form: AdFormState) => {
    const validationError = validateForm(form);
    if (validationError) {
      onToast(validationError, 'error');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        const payload: AdvertisementUpdateInput = toPayload(form);
        await api.updateAdvertisement(editing.id, payload);
        onToast(STRINGS.admin.adUpdated, 'success');
      } else {
        await api.createAdvertisement(toPayload(form));
        onToast(STRINGS.admin.adCreated, 'success');
      }
      setFormOpen(false);
      setEditing(null);
      await Promise.all([refresh(), refreshAnalytics()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : STRINGS.admin.adSaveError, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (ad: Advertisement) => {
    const next: AdStatus = ad.status === 'active' ? 'inactive' : 'active';
    setTogglingId(ad.id);
    try {
      await api.setAdvertisementStatus(ad.id, next);
      onToast(STRINGS.admin.adStatusUpdated, 'success');
      await Promise.all([refresh(), refreshAnalytics()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to update status', 'error');
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setDeletingId(deleting.id);
    try {
      await api.deleteAdvertisement(deleting.id);
      onToast(STRINGS.admin.adDeleted, 'success');
      setDeleting(null);
      await Promise.all([refresh(), refreshAnalytics()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to delete advertisement', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const handleApprove = async (ad: Advertisement) => {
    setTogglingId(ad.id);
    try {
      await api.approveAdvertisement(ad.id);
      onToast(`Approved "${ad.title}" and set active.`, 'success');
      await Promise.all([refresh(), refreshAnalytics()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to approve advertisement', 'error');
    } finally {
      setTogglingId(null);
    }
  };

  const handleReject = async () => {
    if (!rejecting || rejectReason.trim().length < 3) {
      onToast('Please enter a rejection reason (at least 3 characters).', 'error');
      return;
    }
    setTogglingId(rejecting.id);
    try {
      await api.rejectAdvertisement(rejecting.id, rejectReason.trim());
      onToast(`Rejected "${rejecting.title}".`, 'info');
      setRejecting(null);
      setRejectReason('');
      await Promise.all([refresh(), refreshAnalytics()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to reject advertisement', 'error');
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <AdminLayout>
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link
              to="/admin"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4ED8] hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to dashboard
            </Link>
            <h1 className="mt-2 text-[28px] font-bold text-[#0F172A]">
              {STRINGS.admin.advertisements}
            </h1>
            <p className="text-sm text-[#475569]">
              Create bank offers, schedule campaigns, and review customer engagement.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-semibold text-white hover:bg-[#1E40AF]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {STRINGS.admin.adCreate}
          </button>
        </div>

        {offline && <div className="rounded-lg border border-[#FDE68A] bg-[#FEF3C7] p-3 text-sm text-[#B45309]">Reconnecting to the advertisement service…</div>}
        {error && (
          <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-sm text-[#B91C1C]">
            {error}
          </div>
        )}

        <div className="flex gap-2 border-b border-[#E2E8F0]">
          <button
            type="button"
            onClick={() => setActiveTab('campaigns')}
            className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
              activeTab === 'campaigns'
                ? 'border-[#1D4ED8] text-[#1D4ED8]'
                : 'border-transparent text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Campaigns & Approvals ({ads?.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('billing')}
            className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
              activeTab === 'billing'
                ? 'border-[#1D4ED8] text-[#1D4ED8]'
                : 'border-transparent text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Revenue, Pricing & Billing
          </button>
        </div>

        {activeTab === 'billing' ? (
          <AdminBillingPanel onToast={onToast} />
        ) : (
          <>

        <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">{STRINGS.admin.adOverview}</h2>
              <p className="mt-1 text-xs text-[#475569]">
                Campaign-level impressions, clicks, and click-through rate.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void refresh()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh
            </button>
          </div>
          <div className="mt-4">
            <AdAnalyticsSummary
              analytics={analytics ?? null}
              loading={analyticsLoading}
              error={analyticsError}
            />
          </div>
        </section>

        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#0F172A]">All advertisements</h2>
            <span className="text-xs text-[#475569]">
              {loading ? 'Loading…' : `${ads?.length ?? 0} total`}
            </span>
          </div>

          {loading && !ads ? (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {[1, 2, 3].map((item) => (
                <div key={item} className="h-56 animate-pulse rounded-xl border border-[#E2E8F0] bg-white" />
              ))}
            </div>
          ) : !ads || ads.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-white p-8 text-center card-shadow">
              <Megaphone className="mx-auto h-8 w-8 text-[#94A3B8]" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-[#0F172A]">{STRINGS.admin.adNoCampaigns}</p>
              <button
                type="button"
                onClick={openCreate}
                className="mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-semibold text-white hover:bg-[#1E40AF]"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                {STRINGS.admin.adCreate}
              </button>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {ads.map((ad) => (
                <article
                  key={ad.id}
                  className="flex flex-col rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full px-2 py-1 text-[11px] font-semibold ${
                            ad.status === 'active'
                              ? 'bg-[#DCFCE7] text-[#15803D]'
                              : 'bg-[#F1F5F9] text-[#475569]'
                          }`}
                        >
                          {ad.status === 'active' ? 'Active' : 'Inactive'}
                        </span>
                        <span className="rounded bg-[#EFF6FF] px-2 py-1 text-[11px] font-semibold text-[#1D4ED8]">
                          {STRINGS.ads.categoryLabels[ad.category]}
                        </span>
                        {ad.bank_name && (
                          <span className="rounded bg-[#F8FAFC] border border-[#E2E8F0] px-2 py-1 text-[11px] font-medium text-[#475569]">
                            {ad.bank_name}
                          </span>
                        )}
                        {ad.approval_status === 'pending_approval' && (
                          <span className="rounded-full bg-[#FEF3C7] px-2 py-1 text-[11px] font-semibold text-[#B45309]">
                            Pending Approval
                          </span>
                        )}
                        {ad.approval_status === 'rejected' && (
                          <span className="rounded-full bg-[#FEE2E2] px-2 py-1 text-[11px] font-semibold text-[#B91C1C]">
                            Rejected
                          </span>
                        )}
                      </div>
                      <h3 className="mt-2 truncate text-sm font-bold text-[#0F172A]">{ad.title}</h3>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#475569]">
                        {ad.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openEdit(ad)}
                      aria-label={`Edit ${ad.title}`}
                      className="inline-flex min-h-[40px] w-10 shrink-0 items-center justify-center rounded-lg border border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC]"
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="mt-3 space-y-1 text-[11px] text-[#64748B]">
                    <div className="flex items-center justify-between gap-2">
                      <span>Schedule</span>
                      <span className="tabular-nums">
                        {ad.start_date} → {ad.end_date}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>Targeting</span>
                      <span className="truncate">
                        {ad.target_branch ?? 'All branches'}
                        {ad.target_service ? ` · ${ad.target_service}` : ' · All services'}
                      </span>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-[#F8FAFC] p-2.5 text-center">
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                        {STRINGS.admin.adImpressions}
                      </div>
                      <div className="mt-0.5 text-sm font-bold tabular-nums text-[#0F172A]">
                        {ad.impressions}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                        {STRINGS.admin.adClicks}
                      </div>
                      <div className="mt-0.5 text-sm font-bold tabular-nums text-[#0F172A]">
                        {ad.clicks}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                        {STRINGS.admin.adCtr}
                      </div>
                      <div className="mt-0.5 text-sm font-bold tabular-nums text-[#1D4ED8]">
                        {ad.ctr.toFixed(2)}%
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    {ad.approval_status === 'pending_approval' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleApprove(ad)}
                          disabled={togglingId === ad.id}
                          className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded-lg bg-[#15803D] px-3 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejecting(ad);
                            setRejectReason('');
                          }}
                          disabled={togglingId === ad.id}
                          className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1 rounded-lg border border-[#FECACA] bg-white px-3 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50"
                        >
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          Reject
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleToggleStatus(ad)}
                      disabled={togglingId === ad.id}
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
                    >
                      {ad.status === 'active' ? (
                        <>
                          <X className="h-3.5 w-3.5 text-[#B45309]" aria-hidden="true" />
                          {STRINGS.admin.adDeactivate}
                        </>
                      ) : (
                        <>
                          <span className="h-1.5 w-1.5 rounded-full bg-[#15803D]" aria-hidden="true" />
                          {STRINGS.admin.adActivate}
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleting(ad)}
                      disabled={deletingId === ad.id}
                      aria-label={`Delete ${ad.title}`}
                      className="inline-flex min-h-[40px] w-10 items-center justify-center rounded-lg border border-[#FECACA] bg-white text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
          </>
        )}
      </div>

      {rejecting && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl space-y-4">
            <h3 className="text-lg font-bold text-[#0F172A]">Reject Advertisement</h3>
            <p className="text-xs text-[#475569]">
              Provide a reason for rejecting <strong>{rejecting.title}</strong>. The bank manager will see this feedback.
            </p>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g., Destination URL must link to an official bank offer page."
              className="w-full rounded-lg border border-[#E2E8F0] p-3 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejecting(null)}
                className="min-h-[40px] rounded-lg border border-[#E2E8F0] px-4 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleReject()}
                className="min-h-[40px] rounded-lg bg-[#B91C1C] px-4 text-sm font-semibold text-white"
              >
                Reject Campaign
              </button>
            </div>
          </div>
        </div>
      )}

      {formOpen && (
        <AdFormModal
          key={editing?.id ?? 'new'}
          open={formOpen}
          editing={editing}
          services={services}
          saving={saving}
          onClose={() => {
            setFormOpen(false);
            setEditing(null);
          }}
          onSubmit={(form) => void handleSubmit(form)}
        />
      )}

      {deleting && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-[#0F172A]">{STRINGS.admin.adDeleteConfirmTitle}</h3>
            <p className="mt-2 text-sm text-[#475569]">{STRINGS.admin.adDeleteConfirm}</p>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row-reverse">
              <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={deletingId === deleting.id}
                className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-[#B91C1C] px-4 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60"
              >
                {deletingId === deleting.id && (
                  <RotateCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                )}
                {STRINGS.admin.adDeleteConfirmAction}
              </button>
              <button
                type="button"
                onClick={() => setDeleting(null)}
                className="inline-flex h-11 flex-1 items-center justify-center rounded-lg border border-[#E2E8F0] px-4 text-sm font-semibold text-[#0F172A]"
              >
                {STRINGS.admin.adDeleteCancel}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}