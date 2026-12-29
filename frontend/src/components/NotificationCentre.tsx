import React, { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, Check, CheckCheck, AlertCircle, Smartphone } from 'lucide-react';
import { api, getCustomerAccessToken } from '../api/client';
import type { NotificationItem, TokenStatus } from '../types';

interface NotificationCentreProps {
  tokenId: number;
  tokenStatus?: TokenStatus;
  pollTrigger?: string | number | null;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export const NotificationCentre: React.FC<NotificationCentreProps> = ({
  tokenId,
  tokenStatus,
  pollTrigger,
}) => {
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [pushSupported, setPushSupported] = useState(false);
  const [permissionState, setPermissionState] = useState<NotificationPermission | 'unsupported'>('unsupported');
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [vapidConfigured, setVapidConfigured] = useState(false);
  const [vapidPublicKey, setVapidPublicKey] = useState<string | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushFeedback, setPushFeedback] = useState<string | null>(null);

  const hasCredential = Boolean(getCustomerAccessToken(tokenId));

  const fetchNotifications = useCallback(async () => {
    if (!hasCredential) {
      setLoading(false);
      return;
    }
    try {
      const res = await api.getNotifications(tokenId);
      setNotifications(res.notifications);
      setUnreadCount(res.unread_count);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load notifications');
    } finally {
      setLoading(false);
    }
  }, [tokenId, hasCredential]);

  useEffect(() => {
    void fetchNotifications();
  }, [fetchNotifications, pollTrigger, tokenStatus]);

  useEffect(() => {
    const supported =
      typeof window !== 'undefined' &&
      'Notification' in window &&
      'serviceWorker' in navigator &&
      'PushManager' in window;
    setPushSupported(supported);
    if (!supported) {
      setPermissionState('unsupported');
      return;
    }
    setPermissionState(window.Notification.permission);

    void api
      .getVapidPublicKey()
      .then((res) => {
        setVapidConfigured(res.configured);
        setVapidPublicKey(res.public_key);
      })
      .catch(() => {
        setVapidConfigured(false);
      });

    void navigator.serviceWorker
      .getRegistration('/sw.js')
      .then((reg) => reg?.pushManager.getSubscription())
      .then((sub) => {
        setPushSubscribed(Boolean(sub));
      })
      .catch(() => {
        setPushSubscribed(false);
      });
  }, []);

  const handleMarkRead = async (notificationId: number) => {
    try {
      await api.markNotificationRead(notificationId, tokenId);
      setNotifications((prev) =>
        prev.map((n) => (n.id === notificationId ? { ...n, is_read: true } : n))
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
    } catch {
      // keep UI consistent on next poll
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.markAllNotificationsRead(tokenId);
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
      setUnreadCount(0);
    } catch {
      // keep UI consistent on next poll
    }
  };

  const handleEnablePush = async () => {
    if (!pushSupported) {
      setPushFeedback('Browser push notifications are not supported on this device. In-app alerts remain active.');
      return;
    }
    setPushBusy(true);
    setPushFeedback(null);
    try {
      const permission = await window.Notification.requestPermission();
      setPermissionState(permission);
      if (permission !== 'granted') {
        setPushFeedback('Browser notification permission was denied. In-app notifications will still appear here.');
        return;
      }

      if (!vapidConfigured || !vapidPublicKey) {
        setPushFeedback('Browser permission granted. Server VAPID push is not configured; in-app notifications are active.');
        return;
      }

      const registration = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const appServerKey = urlBase64ToUint8Array(vapidPublicKey);
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey.buffer as ArrayBuffer,
      });

      const subJson = subscription.toJSON();
      if (!subJson.endpoint || !subJson.keys?.p256dh || !subJson.keys?.auth) {
        throw new Error('Browser did not return valid push subscription keys.');
      }

      await api.subscribePushNotifications({
        token_id: tokenId,
        endpoint: subJson.endpoint,
        keys: {
          p256dh: subJson.keys.p256dh,
          auth: subJson.keys.auth,
        },
      });
      setPushSubscribed(true);
      setPushFeedback('Browser push notifications enabled for this token.');
    } catch (err) {
      setPushFeedback(
        err instanceof Error
          ? `${err.message} In-app notifications remain active.`
          : 'Unable to enable browser push notifications.'
      );
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisablePush = async () => {
    setPushBusy(true);
    setPushFeedback(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration('/sw.js');
      const sub = await reg?.pushManager.getSubscription();
      const endpoint = sub?.endpoint;
      if (sub) {
        await sub.unsubscribe();
      }
      await api.unsubscribePushNotifications(tokenId, endpoint);
      setPushSubscribed(false);
      setPushFeedback('Browser push notifications disabled.');
    } catch {
      setPushFeedback('Unable to disable browser push notifications.');
    } finally {
      setPushBusy(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-slate-50 transition-colors"
      >
        <div className="flex items-center gap-2.5">
          <div className="relative flex items-center justify-center w-8 h-8 rounded-lg bg-blue-50 text-blue-600">
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </div>
          <div>
            <div className="text-sm font-semibold text-slate-900">Notifications</div>
            <div className="text-xs text-slate-500">
              {unreadCount > 0
                ? `${unreadCount} unread queue update${unreadCount > 1 ? 's' : ''}`
                : 'Queue alerts & status updates'}
            </div>
          </div>
        </div>
        <span className="text-xs font-medium text-blue-600">{open ? 'Hide' : 'View'}</span>
      </button>

      {open && (
        <div className="border-t border-slate-200 p-4 space-y-4">
          {/* Push Notification Settings */}
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Smartphone className="w-4 h-4 text-slate-600 mt-0.5 shrink-0" />
              <div className="text-xs text-slate-600 space-y-0.5">
                <div className="font-semibold text-slate-800">Browser Push Alerts</div>
                {!pushSupported ? (
                  <div>Not supported in this browser. In-app notifications stay active.</div>
                ) : permissionState === 'denied' ? (
                  <div>Permission denied in browser settings. In-app notifications stay active.</div>
                ) : pushSubscribed ? (
                  <div className="text-emerald-700 font-medium">Active for this device</div>
                ) : (
                  <div>Get notified even if you switch tabs.</div>
                )}
              </div>
            </div>

            {pushSupported && permissionState !== 'denied' && (
              pushSubscribed ? (
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={() => void handleDisablePush()}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  <BellOff className="w-3.5 h-3.5" />
                  Disable Push
                </button>
              ) : (
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={() => void handleEnablePush()}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Bell className="w-3.5 h-3.5" />
                  {pushBusy ? 'Enabling...' : 'Enable Notifications'}
                </button>
              )
            )}
          </div>

          {pushFeedback && (
            <div className="text-xs text-slate-600 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
              {pushFeedback}
            </div>
          )}

          {/* Header actions */}
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Recent Alerts ({notifications.length})
            </span>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all as read
              </button>
            )}
          </div>

          {!hasCredential ? (
            <div className="text-xs text-slate-500 py-3 text-center">
              Notification history is only visible on the device that created this token.
            </div>
          ) : loading ? (
            <div className="text-xs text-slate-500 py-3 text-center">Loading notifications...</div>
          ) : error ? (
            <div className="flex items-center gap-2 text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg p-2.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : notifications.length === 0 ? (
            <div className="text-xs text-slate-500 py-3 text-center">
              No notifications yet. You will be alerted as your turn approaches.
            </div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {notifications.map((item) => (
                <div
                  key={item.id}
                  className={`rounded-lg border p-3 transition-colors ${
                    item.is_read
                      ? 'bg-white border-slate-200 text-slate-600'
                      : 'bg-blue-50/70 border-blue-200 text-slate-900'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        {!item.is_read && (
                          <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0" />
                        )}
                        <span className="text-xs font-semibold">{item.title}</span>
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">{item.message}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span className="text-[11px] text-slate-400">
                        {formatTime(item.created_at)}
                      </span>
                      {!item.is_read && (
                        <button
                          type="button"
                          onClick={() => void handleMarkRead(item.id)}
                          className="inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-600 hover:text-blue-700"
                        >
                          <Check className="w-3 h-3" />
                          Read
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
