import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ChartConfiguration } from 'chart.js';
import {
  CheckCircle2,
  Download,
  FileText,
  IndianRupee,
  Receipt,
  RotateCw,
  Settings2,
} from 'lucide-react';
import { api, usePolling } from '../api/client';
import type { ToastMessage } from './Toast';
import { ChartCanvas } from './ChartCanvas';
import type { AdminBillingOverview, AdvertisingInvoice } from '../types';

function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function AdminBillingPanel({
  onToast,
}: {
  onToast: (msg: string, tone?: ToastMessage['tone']) => void;
}) {
  const fetchOverview = useCallback(() => api.getAdminBillingOverview(), []);
  const { data: overview, refresh: refreshOverview } = usePolling<AdminBillingOverview>(fetchOverview, 15000);

  const fetchInvoices = useCallback(() => api.getAdminInvoices(), []);
  const { data: invoices, refresh: refreshInvoices } = usePolling<AdvertisingInvoice[]>(fetchInvoices, 15000);

  const [cpmRate, setCpmRate] = useState('100');
  const [cpcRate, setCpcRate] = useState('2');
  const [taxPercent, setTaxPercent] = useState('0');
  const [savingPricing, setSavingPricing] = useState(false);

  const [billingMonth, setBillingMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [generating, setGenerating] = useState(false);

  const [payingInvoice, setPayingInvoice] = useState<AdvertisingInvoice | null>(null);
  const [txId, setTxId] = useState('');
  const [paidDate, setPaidDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payNotes, setPayNotes] = useState('');
  const [markingPaid, setMarkingPaid] = useState(false);

  useEffect(() => {
    if (!overview) return;
    setCpmRate(String(overview.pricing.cpm_rate));
    setCpcRate(String(overview.pricing.cpc_rate));
    setTaxPercent(String(overview.pricing.tax_percent));
  }, [overview?.pricing.updated_at]);

  const revenueChartConfig = useMemo<ChartConfiguration | null>(() => {
    if (!overview || overview.monthly_revenue.length === 0) return null;
    return {
      type: 'bar',
      data: {
        labels: overview.monthly_revenue.map((m) => m.billing_month),
        datasets: [
          {
            label: 'Monthly Revenue (₹)',
            data: overview.monthly_revenue.map((m) => m.revenue),
            backgroundColor: '#1D4ED8',
            borderRadius: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true } },
      },
    };
  }, [overview?.monthly_revenue]);

  const handleSavePricing = async () => {
    const cpm = Number(cpmRate);
    const cpc = Number(cpcRate);
    const tax = Number(taxPercent);
    if (Number.isNaN(cpm) || cpm < 0 || Number.isNaN(cpc) || cpc < 0 || Number.isNaN(tax) || tax < 0 || tax > 50) {
      onToast('Enter valid non-negative CPM, CPC, and Tax (0-50%) rates.', 'error');
      return;
    }
    setSavingPricing(true);
    try {
      await api.updateBillingPricing({ cpm_rate: cpm, cpc_rate: cpc, tax_percent: tax });
      onToast('Advertising pricing updated.', 'success');
      await refreshOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to update pricing', 'error');
    } finally {
      setSavingPricing(false);
    }
  };

  const handleGenerateInvoices = async () => {
    if (!/^\d{4}-\d{2}$/.test(billingMonth)) {
      onToast('Billing month must be in YYYY-MM format.', 'error');
      return;
    }
    setGenerating(true);
    try {
      const res = await api.generateMonthlyInvoices({ billing_month: billingMonth });
      if (res.generated_count === 0 && res.skipped_bank_ids.length > 0) {
        onToast(`Invoices for ${billingMonth} already exist for all banks.`, 'info');
      } else {
        onToast(`Generated ${res.generated_count} invoice(s) for ${billingMonth}.`, 'success');
      }
      await Promise.all([refreshOverview(), refreshInvoices()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to generate invoices', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleMarkPaid = async () => {
    if (!payingInvoice || txId.trim().length < 3) {
      onToast('Enter a valid transaction/payment reference ID.', 'error');
      return;
    }
    setMarkingPaid(true);
    try {
      await api.markInvoicePaid(payingInvoice.id, {
        transaction_id: txId.trim(),
        paid_date: paidDate || undefined,
        notes: payNotes.trim() || undefined,
      });
      onToast(`Invoice ${payingInvoice.invoice_number} marked as paid.`, 'success');
      setPayingInvoice(null);
      setTxId('');
      setPayNotes('');
      await Promise.all([refreshOverview(), refreshInvoices()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to record payment', 'error');
    } finally {
      setMarkingPaid(false);
    }
  };

  return (
    <div className="space-y-6">
      {overview && (
        <>
          {/* Revenue KPIs */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
              <div className="text-xs font-semibold text-[#475569]">Total Ad Revenue</div>
              <div className="mt-2 text-2xl font-extrabold tabular-nums text-[#0F172A]">
                {formatInr(overview.total_revenue)}
              </div>
              <div className="mt-1 text-[11px] text-[#64748B]">
                This month: {formatInr(overview.current_month_revenue)}
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
              <div className="text-xs font-semibold text-[#475569]">Outstanding Invoices</div>
              <div className="mt-2 text-2xl font-extrabold tabular-nums text-[#B45309]">
                {formatInr(overview.outstanding_amount)}
              </div>
              <div className="mt-1 text-[11px] text-[#64748B]">
                {overview.pending_invoices_count} unpaid · {overview.paid_invoices_count} paid
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
              <div className="text-xs font-semibold text-[#475569]">Platform Impressions / Clicks</div>
              <div className="mt-2 text-2xl font-extrabold tabular-nums text-[#0F172A]">
                {overview.total_impressions.toLocaleString('en-IN')} /{' '}
                {overview.total_clicks.toLocaleString('en-IN')}
              </div>
              <div className="mt-1 text-[11px] text-[#64748B]">
                {overview.active_campaigns_count} active campaigns
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow">
              <div className="text-xs font-semibold text-[#475569]">Pending Approvals</div>
              <div className="mt-2 text-2xl font-extrabold tabular-nums text-[#1D4ED8]">
                {overview.pending_approvals_count}
              </div>
              <div className="mt-1 text-[11px] text-[#64748B]">Submitted by banks</div>
            </div>
          </div>

          {/* Pricing Config + Monthly Invoice Generator */}
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 card-shadow space-y-3">
              <div className="flex items-center gap-2">
                <Settings2 className="h-4 w-4 text-[#1D4ED8]" />
                <h3 className="text-sm font-bold text-[#0F172A]">Advertising Pricing (INR)</h3>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#475569]">
                    CPM (₹ / 1,000 impr.)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={cpmRate}
                    onChange={(e) => setCpmRate(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-[#E2E8F0] px-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#475569]">
                    CPC (₹ / click)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={cpcRate}
                    onChange={(e) => setCpcRate(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-[#E2E8F0] px-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#475569]">Tax (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step="0.5"
                    value={taxPercent}
                    onChange={(e) => setTaxPercent(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-[#E2E8F0] px-2.5 text-sm"
                  />
                </div>
              </div>
              <button
                type="button"
                disabled={savingPricing}
                onClick={() => void handleSavePricing()}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-xs font-semibold text-white hover:bg-[#1E40AF]"
              >
                {savingPricing && <RotateCw className="h-3.5 w-3.5 animate-spin" />}
                Save Pricing Rates
              </button>
            </section>

            <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 card-shadow space-y-3">
              <div className="flex items-center gap-2">
                <Receipt className="h-4 w-4 text-[#1D4ED8]" />
                <h3 className="text-sm font-bold text-[#0F172A]">Generate Monthly Invoices</h3>
              </div>
              <p className="text-xs text-[#475569]">
                Calculates valid impressions & clicks per bank for the selected billing month.
                Duplicate invoices for the same bank & month are prevented automatically.
              </p>
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#475569]">
                    Billing Month
                  </label>
                  <input
                    type="month"
                    value={billingMonth}
                    onChange={(e) => setBillingMonth(e.target.value)}
                    className="mt-1 min-h-[40px] rounded-lg border border-[#E2E8F0] px-3 text-sm"
                  />
                </div>
                <button
                  type="button"
                  disabled={generating}
                  onClick={() => void handleGenerateInvoices()}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#0F172A] px-4 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  {generating && <RotateCw className="h-3.5 w-3.5 animate-spin" />}
                  Generate Monthly Invoices
                </button>
              </div>
            </section>
          </div>

          {/* Bank-wise revenue & Monthly chart */}
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 card-shadow">
              <h3 className="mb-3 text-sm font-bold text-[#0F172A]">Bank-Wise Advertising Revenue</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8FAFC] text-[10px] uppercase tracking-wider text-[#64748B]">
                    <tr>
                      <th className="px-3 py-2">Bank</th>
                      <th className="px-3 py-2 text-right">Impr.</th>
                      <th className="px-3 py-2 text-right">Clicks</th>
                      <th className="px-3 py-2 text-right">Paid</th>
                      <th className="px-3 py-2 text-right">Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {overview.bank_revenue.map((b) => (
                      <tr key={b.bank_id}>
                        <td className="px-3 py-2 font-semibold text-[#0F172A]">{b.bank_name}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{b.total_impressions}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{b.total_clicks}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-[#15803D]">
                          {formatInr(b.paid_amount)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-[#B45309]">
                          {formatInr(b.outstanding_amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 card-shadow">
              <h3 className="mb-3 text-sm font-bold text-[#0F172A]">Monthly Revenue (INR)</h3>
              {revenueChartConfig ? (
                <ChartCanvas config={revenueChartConfig} heightClass="h-48" />
              ) : (
                <div className="flex h-48 items-center justify-center text-xs text-[#64748B]">
                  Generate a monthly invoice to see revenue trends.
                </div>
              )}
            </section>
          </div>
        </>
      )}

      {/* Invoices Table */}
      <section className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white card-shadow">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-4 py-3">
          <div className="flex items-center gap-2">
            <IndianRupee className="h-4 w-4 text-[#1D4ED8]" />
            <h3 className="text-sm font-bold text-[#0F172A]">All Bank Invoices</h3>
          </div>
        </div>
        <table className="w-full min-w-[820px] text-left text-xs">
          <thead className="bg-[#F8FAFC] text-[11px] uppercase tracking-wider text-[#475569]">
            <tr>
              <th className="px-4 py-3">Invoice #</th>
              <th className="px-4 py-3">Bank</th>
              <th className="px-4 py-3">Period</th>
              <th className="px-4 py-3 text-right">Impr. / Clicks</th>
              <th className="px-4 py-3 text-right">Total</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {!invoices || invoices.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-[#475569]">
                  <FileText className="mx-auto h-6 w-6 text-[#94A3B8]" />
                  <p className="mt-1">No invoices generated yet.</p>
                </td>
              </tr>
            ) : (
              invoices.map((inv) => (
                <tr key={inv.id}>
                  <td className="px-4 py-3 font-semibold text-[#0F172A]">{inv.invoice_number}</td>
                  <td className="px-4 py-3 text-[#0F172A]">{inv.bank_name}</td>
                  <td className="px-4 py-3 tabular-nums text-[#475569]">{inv.billing_month}</td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {inv.total_impressions} / {inv.total_clicks}
                  </td>
                  <td className="px-4 py-3 text-right font-bold tabular-nums">
                    {formatInr(inv.total_amount)}
                  </td>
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
                  <td className="px-4 py-3 text-right space-x-2">
                    <button
                      type="button"
                      onClick={() => void api.downloadInvoicePdf(inv.id, inv.invoice_number)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 py-1 text-xs font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      PDF
                    </button>
                    {inv.status !== 'paid' && inv.status !== 'cancelled' && (
                      <button
                        type="button"
                        onClick={() => {
                          setPayingInvoice(inv);
                          setTxId('');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#15803D] px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Mark Paid
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      {payingInvoice && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl space-y-4">
            <h3 className="text-lg font-bold text-[#0F172A]">
              Record Payment — {payingInvoice.invoice_number}
            </h3>
            <p className="text-xs text-[#475569]">
              Amount: <strong>{formatInr(payingInvoice.total_amount)}</strong> ({payingInvoice.bank_name})
            </p>
            <div>
              <label className="block text-xs font-semibold text-[#475569]">
                Payment Reference / Transaction ID
              </label>
              <input
                value={txId}
                onChange={(e) => setTxId(e.target.value)}
                placeholder="NEFT/UTR-2026-001"
                className="mt-1 min-h-[42px] w-full rounded-lg border border-[#E2E8F0] px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#475569]">Payment Date</label>
              <input
                type="date"
                value={paidDate}
                onChange={(e) => setPaidDate(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-lg border border-[#E2E8F0] px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#475569]">Notes (optional)</label>
              <input
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-lg border border-[#E2E8F0] px-3 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayingInvoice(null)}
                className="min-h-[40px] rounded-lg border border-[#E2E8F0] px-4 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={markingPaid}
                onClick={() => void handleMarkPaid()}
                className="min-h-[40px] rounded-lg bg-[#15803D] px-4 text-sm font-semibold text-white"
              >
                {markingPaid ? 'Saving...' : 'Confirm Payment'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
