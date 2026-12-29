import React from 'react';
import { Bell, CheckCircle2, Send, Smartphone } from 'lucide-react';
import type { NotificationAnalytics } from '../types';

interface AdminNotificationAnalyticsProps {
  analytics: NotificationAnalytics | null;
  loading?: boolean;
  error?: string | null;
}

export const AdminNotificationAnalytics: React.FC<AdminNotificationAnalyticsProps> = ({
  analytics,
  loading,
  error,
}) => {
  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 sm:p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-blue-600" />
          <h2 className="text-sm sm:text-base font-semibold text-slate-900">
            Customer Notification Analytics
          </h2>
        </div>
        <span className="text-xs text-slate-500">Live Delivery Metrics</span>
      </div>

      {loading ? (
        <div className="text-xs text-slate-500 py-3">Loading notification metrics...</div>
      ) : error ? (
        <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg p-3">
          {error}
        </div>
      ) : !analytics ? (
        <div className="text-xs text-slate-500 py-3">No notification metrics available.</div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <div className="text-xs text-slate-500">Total Alerts</div>
              <div className="text-lg font-bold text-slate-900 mt-0.5">
                {analytics.total_notifications}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <div className="flex items-center gap-1 text-xs text-slate-500">
                <Smartphone className="w-3.5 h-3.5" />
                Active Push Devices
              </div>
              <div className="text-lg font-bold text-slate-900 mt-0.5">
                {analytics.active_subscriptions_count}
              </div>
            </div>
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3">
              <div className="flex items-center gap-1 text-xs text-emerald-700">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Push Sent
              </div>
              <div className="text-lg font-bold text-emerald-900 mt-0.5">
                {analytics.push_sent_count}
              </div>
            </div>
            <div className="rounded-lg bg-amber-50 border border-amber-200 p-3">
              <div className="flex items-center gap-1 text-xs text-amber-700">
                <Send className="w-3.5 h-3.5" />
                Push Failed
              </div>
              <div className="text-lg font-bold text-amber-900 mt-0.5">
                {analytics.push_failed_count}
              </div>
            </div>
          </div>

          {Object.keys(analytics.by_event_type).length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {Object.entries(analytics.by_event_type).map(([eventType, count]) => (
                <span
                  key={eventType}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 text-xs text-slate-700"
                >
                  <span className="font-medium">{eventType.replace(/_/g, ' ')}</span>
                  <span className="font-bold text-slate-900">{count}</span>
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};
