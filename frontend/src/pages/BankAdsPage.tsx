import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  IndianRupee,
  Megaphone,
  MousePointerClick,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  RotateCw,
  Send,
  Trash2,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import { api, usePolling } from '../api/client';
import { AdminLayout } from '../components/AdminLayout';
import type { ToastMessage } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { STRINGS } from '../i18n/en';
import type {
  AdCategory,
  AdStatus,
  Advertisement,
  AdvertisementInput,
  AdvertisingInvoice,
  BankBillingSummary,
  ServiceItem,
} from '../types';

interface BankAdFormState {
  campaign_name: string;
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

function toUTCDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDaysUTC(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return toUTCDate(d);
}

function emptyBankForm(): BankAdFormState {
  return {
    campaign_name: '',
    title: '',
    description: '',
    image_url: '',
    destination_url: '',
    category: 'savings',
    start_date: toUTCDate(new Date()),
    end_date: addDaysUTC(30),
    status: 'pending_approval',
    target_branch: '',
    target_service: '',
  };
}

function formFromAd(ad: Advertisement): BankAdFormState {
  return {
    campaign_name: ad.campaign_name ?? '',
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

function isValidHttpOrDataImg(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.startsWith('data:image/')) {
    return /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(trimmed) && trimmed.length <= 650_000;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function ApprovalBadge({ status }: { status: string }) {
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#DCFCE7] px-2.5 py-0.5 text-[11px] font-semibold text-[#15803D]">
        <CheckCircle2 className="h-3 w-3" />
        Approved
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#FEE2E2] px-2.5 py-0.5 text-[11px] font-semibold text-[#B91C1C]">
        <AlertCircle className="h-3 w-3" />
        Rejected
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-semibold text-[#B45309]">
      Pending Approval
    </span>
  );
}

export function BankAdsPage({
  onToast,
}: {
  onToast: (msg: string, tone?: ToastMessage['tone']) => void;
}) {
  const { user } = useAuth();
  const [tab, setTab] = useState<'campaigns' | 'invoices'>('campaigns');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Advertisement | null>(null);
  const [form, setForm] = useState<BankAdFormState>(emptyBankForm);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [services, setServices] = useState<ServiceItem[]>([]);

  const fetchAds = useCallback(() => api.getBankAdvertisements(), []);
  const { data: ads, loading, error, refresh } = usePolling<Advertisement[]>(fetchAds, 15000);

  const fetchSummary = useCallback(() => api.getBankBillingSummary(), []);
  const { data: summary, refresh: refreshSummary } = usePolling<BankBillingSummary>(fetchSummary, 15000);

  const fetchInvoices = useCallback(() => api.getBankInvoices(), []);
  const { data: invoices, refresh: refreshInvoices } = usePolling<AdvertisingInvoice[]>(fetchInvoices, 30000);

  useEffect(() => {
    api
      .getServices()
      .then(setServices)
      .catch(() => undefined);
  }, []);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyBankForm());
    setFormOpen(true);
  };

  const openEdit = (ad: Advertisement) => {
    setEditing(ad);
    setForm(formFromAd(ad));
    setFormOpen(true);
  };

  const handleImageUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      onToast('Please upload a PNG, JPEG, or WEBP image.', 'error');
      return;
    }
    if (file.size > 450_000) {
      onToast('Image file must be under 450 KB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((prev) => ({ ...prev, image_url: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (submitForApproval: boolean) => {
    if (form.title.trim().length < 3 || form.description.trim().length < 10) {
      onToast(STRINGS.admin.adValidationRequired, 'error');
      return;
    }
    if (!isHttpUrl(form.destination_url)) {
      onToast(STRINGS.admin.adValidationUrl, 'error');
      return;
    }
    if (form.image_url.trim() && !isValidHttpOrDataImg(form.image_url)) {
      onToast('Image must be a valid https:// URL or uploaded PNG/JPEG/WEBP (<450KB).', 'error');
      return;
    }
    if (!form.start_date || !form.end_date || form.end_date < form.start_date) {
      onToast(STRINGS.admin.adValidationDates, 'error');
      return;
    }

    const payload: AdvertisementInput = {
      campaign_name: form.campaign_name.trim() || null,
      title: form.title.trim(),
      description: form.description.trim(),
      image_url: form.image_url.trim() || null,
      destination_url: form.destination_url.trim(),
      category: form.category,
      start_date: form.start_date,
      end_date: form.end_date,
      status: submitForApproval ? 'pending_approval' : 'draft',
      target_branch: form.target_branch.trim() || null,
      target_service: form.target_service || null,
    };

    setSaving(true);
    try {
      if (editing) {
        await api.updateBankAdvertisement(editing.id, payload);
        onToast('Advertisement updated and queued for review.', 'success');
      } else {
        await api.createBankAdvertisement(payload);
        onToast(
          submitForApproval
            ? 'Advertisement submitted for WaitWise Admin approval.'
            : 'Advertisement saved as draft.',
          'success'
        );
      }
      setFormOpen(false);
      setEditing(null);
      await Promise.all([refresh(), refreshSummary()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to save advertisement', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitForApproval = async (ad: Advertisement) => {
    setBusyId(ad.id);
    try {
      await api.submitBankAdvertisement(ad.id);
      onToast('Submitted for WaitWise Admin approval.', 'success');
      await Promise.all([refresh(), refreshSummary()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to submit advertisement', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (ad: Advertisement) => {
    const next: AdStatus = ad.status === 'active' ? 'paused' : 'active';
    setBusyId(ad.id);
    try {
      await api.setBankAdvertisementStatus(ad.id, next);
      onToast(next === 'active' ? 'Campaign activated.' : 'Campaign paused.', 'success');
      await Promise.all([refresh(), refreshSummary()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to update campaign status', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (ad: Advertisement) => {
    setBusyId(ad.id);
    try {
      await api.deleteBankAdvertisement(ad.id);
      onToast('Campaign deleted.', 'success');
      await Promise.all([refresh(), refreshSummary()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to delete campaign', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadPdf = async (inv: AdvertisingInvoice) => {
    setDownloadingId(inv.id);
    try {
      await api.downloadInvoicePdf(inv.id, inv.invoice_number);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to download PDF', 'error');
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <AdminLayout>
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center rounded-full bg-[#DBEAFE] px-2.5 py-0.5 text-xs font-semibold text-[#1D4ED8]">
              {user?.bank_name ?? 'Bank Partner Portal'}
            </span>
            <h1 className="mt-1.5 text-[28px] font-bold text-[#0F172A]">
              Bank Advertising & Billing
            </h1>
            <p className="text-sm text-[#475569]">
              Create sponsored campaigns, track impressions & clicks, and manage monthly invoices.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-semibold text-white hover:bg-[#1E40AF]"
          >
            <Plus className="h-4 w-4" />
            New Advertisement
          </button>
        </div>

        {/* Summary KPIs */}
        {summary && (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#475569]">
                  <Megaphone className="h-4 w-4 text-[#1D4ED8]" />
                  Active Campaigns
                </div>
                <div className="mt-2 text-2xl font-extrabold text-[#0F172A]">
                  {summary.active_campaigns}
                </div>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#475569]">
                  <Eye className="h-4 w-4 text-[#1D4ED8]" />
                  Valid Impressions
                </div>
                <div className="mt-2 text-2xl font-extrabold tabular-nums text-[#0F172A]">
                  {summary.total_impressions.toLocaleString('en-IN')}
                </div>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#475569]">
                  <MousePointerClick className="h-4 w-4 text-[#1D4ED8]" />
                  Valid Clicks
                </div>
                <div className="mt-2 text-2xl font-extrabold tabular-nums text-[#0F172A]">
                  {summary.total_clicks.toLocaleString('en-IN')}
                </div>
                <div className="mt-0.5 text-[11px] text-[#64748B]">CTR {summary.ctr.toFixed(2)}%</div>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#475569]">
                  <TrendingUp className="h-4 w-4 text-[#1D4ED8]" />
                  This Month Spend
                </div>
                <div className="mt-2 text-2xl font-extrabold tabular-nums text-[#0F172A]">
                  {formatInr(summary.current_month_spend)}
                </div>
                <div className="mt-0.5 text-[11px] text-[#64748B]">
                  Est. Total {formatInr(summary.estimated_total_spend)}
                </div>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#475569]">
                  <IndianRupee className="h-4 w-4 text-[#B45309]" />
                  Outstanding Due
                </div>
                <div className="mt-2 text-2xl font-extrabold tabular-nums text-[#B45309]">
                  {formatInr(summary.outstanding_amount)}
                </div>
                <div className="mt-0.5 text-[11px] text-[#15803D]">
                  Paid {formatInr(summary.paid_amount)}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2.5 text-xs text-[#1E3A8A]">
              Current WaitWise Ad Rates:{' '}
              <strong>{formatInr(summary.pricing.cpm_rate)} / 1,000 valid impressions (CPM)</strong> ·{' '}
              <strong>{formatInr(summary.pricing.cpc_rate)} / valid click (CPC)</strong>
              {summary.pricing.tax_percent > 0 && ` · ${summary.pricing.tax_percent}% tax`}
            </div>
          </>
        )}

        {/* Tabs */}
        <div className="flex gap-2 border-b border-[#E2E8F0]">
          <button
            type="button"
            onClick={() => setTab('campaigns')}
            className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
              tab === 'campaigns'
                ? 'border-[#1D4ED8] text-[#1D4ED8]'
                : 'border-transparent text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            My Campaigns ({ads?.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('invoices');
              void refreshInvoices();
            }}
            className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
              tab === 'invoices'
                ? 'border-[#1D4ED8] text-[#1D4ED8]'
                : 'border-transparent text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Invoices & Payments ({invoices?.length ?? 0})
          </button>
        </div>

        {tab === 'campaigns' ? (
          loading && !ads ? (
            <div className="h-48 animate-pulse rounded-xl border border-[#E2E8F0] bg-white" />
          ) : error ? (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#B91C1C]">
              {error}
            </div>
          ) : !ads || ads.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-white p-8 text-center">
              <Megaphone className="mx-auto h-8 w-8 text-[#94A3B8]" />
              <p className="mt-2 text-sm font-semibold text-[#0F172A]">
                No advertisements yet for your bank.
              </p>
              <button
                type="button"
                onClick={openCreate}
                className="mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-semibold text-white"
              >
                <Plus className="h-4 w-4" />
                Create First Campaign
              </button>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {ads.map((ad) => (
                <article
                  key={ad.id}
                  className="flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow space-y-3"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap gap-1.5">
                        <ApprovalBadge status={ad.approval_status} />
                        <span className="rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-semibold capitalize text-[#475569]">
                          {ad.status.replace('_', ' ')}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => openEdit(ad)}
                        aria-label={`Edit ${ad.title}`}
                        className="rounded-lg border border-[#E2E8F0] p-1.5 text-[#475569] hover:bg-[#F8FAFC]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {ad.image_url && (
                      <img
                        src={ad.image_url}
                        alt={ad.title}
                        className="mt-3 h-28 w-full rounded-lg object-cover border border-[#E2E8F0]"
                      />
                    )}

                    <h3 className="mt-3 text-sm font-bold text-[#0F172A]">{ad.title}</h3>
                    {ad.campaign_name && (
                      <p className="text-[11px] font-medium text-[#1D4ED8]">{ad.campaign_name}</p>
                    )}
                    <p className="mt-1 line-clamp-2 text-xs text-[#475569]">{ad.description}</p>

                    {ad.rejection_reason && (
                      <div className="mt-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-2 text-[11px] text-[#B91C1C]">
                        <strong>Rejection reason:</strong> {ad.rejection_reason}
                      </div>
                    )}

                    <div className="mt-2 text-[11px] text-[#64748B]">
                      {ad.start_date} → {ad.end_date} ·{' '}
                      {ad.target_service ? `Service ${ad.target_service}` : 'All services'}
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="grid grid-cols-4 gap-1.5 rounded-lg bg-[#F8FAFC] p-2 text-center">
                      <div>
                        <div className="text-[10px] text-[#64748B]">Impr.</div>
                        <div className="text-xs font-bold tabular-nums">{ad.impressions}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-[#64748B]">Clicks</div>
                        <div className="text-xs font-bold tabular-nums">{ad.clicks}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-[#64748B]">CTR</div>
                        <div className="text-xs font-bold tabular-nums text-[#1D4ED8]">
                          {ad.ctr.toFixed(1)}%
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-[#64748B]">Spend</div>
                        <div className="text-xs font-bold tabular-nums text-[#0F172A]">
                          {formatInr(ad.estimated_spend)}
                        </div>
                      </div>
                    </div>

                    <div className="flex gap-2">
                      {ad.approval_status === 'approved' ? (
                        <button
                          type="button"
                          disabled={busyId === ad.id}
                          onClick={() => void handleToggleActive(ad)}
                          className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                        >
                          {ad.status === 'active' ? (
                            <>
                              <PauseCircle className="h-3.5 w-3.5 text-[#B45309]" />
                              Pause
                            </>
                          ) : (
                            <>
                              <PlayCircle className="h-3.5 w-3.5 text-[#15803D]" />
                              Activate
                            </>
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === ad.id}
                          onClick={() => void handleSubmitForApproval(ad)}
                          className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 text-xs font-semibold text-white hover:bg-[#1E40AF]"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Submit for Approval
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === ad.id}
                        onClick={() => void handleDelete(ad)}
                        aria-label={`Delete ${ad.title}`}
                        className="inline-flex min-h-[38px] w-10 items-center justify-center rounded-lg border border-[#FECACA] text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white card-shadow">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[11px] uppercase tracking-wider text-[#475569]">
                <tr>
                  <th className="px-4 py-3 font-semibold">Invoice #</th>
                  <th className="px-4 py-3 font-semibold">Period</th>
                  <th className="px-4 py-3 text-right font-semibold">Impressions</th>
                  <th className="px-4 py-3 text-right font-semibold">Clicks</th>
                  <th className="px-4 py-3 text-right font-semibold">Total Payable</th>
                  <th className="px-4 py-3 font-semibold">Due Date</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">PDF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {!invoices || invoices.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-[#475569]">
                      <FileText className="mx-auto h-7 w-7 text-[#94A3B8]" />
                      <p className="mt-2">No monthly invoices generated yet.</p>
                    </td>
                  </tr>
                ) : (
                  invoices.map((inv) => (
                    <tr key={inv.id}>
                      <td className="px-4 py-3 font-semibold text-[#0F172A]">
                        {inv.invoice_number}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-[#475569]">{inv.billing_month}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {inv.total_impressions.toLocaleString('en-IN')}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {inv.total_clicks.toLocaleString('en-IN')}
                      </td>
                      <td className="px-4 py-3 text-right font-bold tabular-nums text-[#0F172A]">
                        {formatInr(inv.total_amount)}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-[#475569]">{inv.due_date}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                            inv.status === 'paid'
                              ? 'bg-[#DCFCE7] text-[#15803D]'
                              : 'bg-[#FEF3C7] text-[#B45309]'
                          }`}
                        >
                          {inv.status}
                        </span>
                        {inv.payment_reference && (
                          <div className="mt-0.5 text-[10px] text-[#64748B]">
                            Ref: {inv.payment_reference}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={downloadingId === inv.id}
                          onClick={() => void handleDownloadPdf(inv)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF]"
                        >
                          <Download className="h-3.5 w-3.5" />
                          PDF
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between">
              <h2 className="text-lg font-bold text-[#0F172A]">
                {editing ? 'Edit Advertisement' : 'Create Bank Advertisement'}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg border border-[#E2E8F0] p-1.5 text-[#475569]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div>
                <label className={labelClass} htmlFor="bank-ad-campaign">
                  Campaign Name
                </label>
                <input
                  id="bank-ad-campaign"
                  value={form.campaign_name}
                  onChange={(e) => setForm((p) => ({ ...p, campaign_name: e.target.value }))}
                  placeholder="Q1 Digital Savings Drive"
                  className={`${inputClass} mt-1`}
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="bank-ad-cat">
                  Category
                </label>
                <select
                  id="bank-ad-cat"
                  value={form.category}
                  onChange={(e) => setForm((p) => ({ ...p, category: e.target.value as AdCategory }))}
                  className={`${inputClass} mt-1`}
                >
                  {(Object.keys(STRINGS.ads.categoryLabels) as AdCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {STRINGS.ads.categoryLabels[cat]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className={labelClass} htmlFor="bank-ad-title">
                  Advertisement Title
                </label>
                <input
                  id="bank-ad-title"
                  value={form.title}
                  onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                  className={`${inputClass} mt-1`}
                />
              </div>
              <div className="md:col-span-2">
                <label className={labelClass} htmlFor="bank-ad-desc">
                  Short Description
                </label>
                <textarea
                  id="bank-ad-desc"
                  rows={3}
                  value={form.description}
                  onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                  className={`${inputClass} mt-1 py-2`}
                />
              </div>
              <div className="md:col-span-2">
                <label className={labelClass} htmlFor="bank-ad-dest">
                  Destination URL
                </label>
                <input
                  id="bank-ad-dest"
                  type="url"
                  value={form.destination_url}
                  onChange={(e) => setForm((p) => ({ ...p, destination_url: e.target.value }))}
                  placeholder="https://yourbank.com/offer"
                  className={`${inputClass} mt-1`}
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="bank-ad-start">
                  Start Date
                </label>
                <input
                  id="bank-ad-start"
                  type="date"
                  value={form.start_date}
                  onChange={(e) => setForm((p) => ({ ...p, start_date: e.target.value }))}
                  className={`${inputClass} mt-1`}
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="bank-ad-end">
                  End Date
                </label>
                <input
                  id="bank-ad-end"
                  type="date"
                  value={form.end_date}
                  onChange={(e) => setForm((p) => ({ ...p, end_date: e.target.value }))}
                  className={`${inputClass} mt-1`}
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="bank-ad-service">
                  Target Service
                </label>
                <select
                  id="bank-ad-service"
                  value={form.target_service}
                  onChange={(e) => setForm((p) => ({ ...p, target_service: e.target.value }))}
                  className={`${inputClass} mt-1`}
                >
                  <option value="">All services</option>
                  {services.map((s) => (
                    <option key={s.id} value={s.code}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelClass} htmlFor="bank-ad-upload">
                  Upload Banner Image (PNG/JPG/WEBP)
                </label>
                <label
                  htmlFor="bank-ad-upload"
                  className="mt-1 flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-[#94A3B8] bg-[#F8FAFC] px-3 text-xs font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF]"
                >
                  <Upload className="h-4 w-4" />
                  Choose Image File
                </label>
                <input
                  id="bank-ad-upload"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleImageUpload}
                  className="sr-only"
                />
              </div>
              <div className="md:col-span-2">
                <label className={labelClass} htmlFor="bank-ad-img-url">
                  Or Image URL
                </label>
                <input
                  id="bank-ad-img-url"
                  value={form.image_url}
                  onChange={(e) => setForm((p) => ({ ...p, image_url: e.target.value }))}
                  placeholder="https://... (optional)"
                  className={`${inputClass} mt-1`}
                />
              </div>
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-[#E2E8F0] pt-4">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="min-h-[42px] rounded-lg border border-[#E2E8F0] px-4 text-sm font-semibold text-[#0F172A]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave(false)}
                className="min-h-[42px] rounded-lg border border-[#1D4ED8] px-4 text-sm font-semibold text-[#1D4ED8]"
              >
                Save Draft
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave(true)}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-sm font-semibold text-white"
              >
                {saving && <RotateCw className="h-4 w-4 animate-spin" />}
                Submit for Approval
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
