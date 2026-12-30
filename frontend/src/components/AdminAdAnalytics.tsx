import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Megaphone, MousePointerClick, TrendingUp, Eye } from 'lucide-react';
import { api, usePolling } from '../api/client';
import { STRINGS } from '../i18n/en';
import type { AdAnalytics } from '../types';

export function AdminAdAnalytics() {
  const fetchAnalytics = useCallback(() => api.getAdAnalytics(), []);
  const { data, loading, error } = usePolling<AdAnalytics>(fetchAnalytics, 30000);

  return (
    <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Megaphone className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#0F172A]">Advertisement Analytics</h2>
        </div>
        <Link
          to="/admin/advertisements"
          className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:underline"
        >
          Manage ads
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>

      {loading ? (
        <p className="mt-3 text-xs text-[#475569]">Loading ad analytics…</p>
      ) : error ? (
        <p className="mt-3 text-xs text-[#B91C1C]">{error}</p>
      ) : !data ? (
        <p className="mt-3 text-xs text-[#475569]">No ad analytics available.</p>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="text-[11px] text-[#475569]">Active campaigns</div>
              <div className="mt-1 text-lg font-bold text-[#0F172A]">
                {data.overview.active_advertisements}
              </div>
            </div>
            <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="flex items-center gap-1 text-[11px] text-[#475569]">
                <Eye className="h-3 w-3" aria-hidden="true" />
                Impressions
              </div>
              <div className="mt-1 text-lg font-bold text-[#0F172A]">
                {data.overview.total_impressions}
              </div>
            </div>
            <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="flex items-center gap-1 text-[11px] text-[#475569]">
                <MousePointerClick className="h-3 w-3" aria-hidden="true" />
                Clicks
              </div>
              <div className="mt-1 text-lg font-bold text-[#0F172A]">
                {data.overview.total_clicks}
              </div>
            </div>
            <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <div className="flex items-center gap-1 text-[11px] text-[#475569]">
                <TrendingUp className="h-3 w-3" aria-hidden="true" />
                Overall CTR
              </div>
              <div className="mt-1 text-lg font-bold text-[#1D4ED8]">
                {data.overview.overall_ctr.toFixed(2)}%
              </div>
            </div>
          </div>

          {data.campaigns.length > 0 && (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-[11px]">
                <thead>
                  <tr className="text-[10px] uppercase tracking-wider text-[#64748B]">
                    <th className="py-2 text-left font-semibold">Campaign</th>
                    <th className="py-2 text-left font-semibold">Category</th>
                    <th className="py-2 text-right font-semibold">Impressions</th>
                    <th className="py-2 text-right font-semibold">Clicks</th>
                    <th className="py-2 text-right font-semibold">CTR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {data.campaigns.slice(0, 5).map((campaign) => (
                    <tr key={campaign.id}>
                      <td className="py-2 font-medium text-[#0F172A]">{campaign.title}</td>
                      <td className="py-2 text-[#475569]">
                        {STRINGS.ads.categoryLabels[campaign.category]}
                      </td>
                      <td className="py-2 text-right tabular-nums text-[#0F172A]">
                        {campaign.impressions}
                      </td>
                      <td className="py-2 text-right tabular-nums text-[#0F172A]">
                        {campaign.clicks}
                      </td>
                      <td className="py-2 text-right tabular-nums font-semibold text-[#1D4ED8]">
                        {campaign.ctr.toFixed(2)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="mt-3 text-[11px] leading-relaxed text-[#64748B]">
            CTR = clicks / impressions × 100. Revenue is not tracked.
          </p>
        </>
      )}
    </div>
  );
}