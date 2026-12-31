import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AuthUser,
  AdAnalytics,
  AdStatus,
  AdminBillingOverview,
  Advertisement,
  AdvertisementCustomer,
  AdvertisementInput,
  AdvertisementUpdateInput,
  AdvertisingInvoice,
  AdvertisingPricing,
  BankBillingSummary,
  CounterDetail,
  CounterStatus,
  DashboardData,
  DisplayData,
  ForecastData,
  HeatmapData,
  LoginResponse,
  NoShowSettings,
  NotificationAnalytics,
  NotificationItem,
  NotificationListResponse,
  PredictionOverview,
  ServiceItem,
  SimulationResult,
  TokenDetail,
  VapidPublicKeyResponse,
  WaitTimePrediction,
} from '../types';
const rawApiBase = (import.meta.env.VITE_API_BASE_URL || '/api').trim();
const API_BASE = rawApiBase.replace(/\/+$/, '') || '/api';
const AUTH_TOKEN_KEY = 'crowdguard_auth_token';
const CUSTOMER_ACCESS_PREFIX = 'waitwise_token_access_';

export function getCustomerAccessToken(tokenId: number | string): string | null {
  try {
    return localStorage.getItem(`${CUSTOMER_ACCESS_PREFIX}${tokenId}`);
  } catch {
    return null;
  }
}

export function setCustomerAccessToken(tokenId: number | string, accessToken: string | null | undefined) {
  if (!accessToken) return;
  try {
    localStorage.setItem(`${CUSTOMER_ACCESS_PREFIX}${tokenId}`, accessToken);
  } catch {
    // ignore storage quota errors
  }
}

function customerHeaders(tokenId: number | string): Record<string, string> {
  const ct = getCustomerAccessToken(tokenId);
  return ct ? { 'X-Customer-Token': ct } : {};
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(fn: (() => void) | null) {
  unauthorizedHandler = fn;
}

export function getStoredAuthToken(): string | null {
  return localStorage.getItem(AUTH_TOKEN_KEY);
}

export function setStoredAuthToken(token: string | null) {
  if (token) {
    localStorage.setItem(AUTH_TOKEN_KEY, token);
  } else {
    localStorage.removeItem(AUTH_TOKEN_KEY);
  }
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const token = getStoredAuthToken();
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options?.headers ?? {}),
    },
    ...options,
  });

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      // ignore non-json
    }
    if (res.status === 401 && path !== '/auth/login') {
      setStoredAuthToken(null);
      unauthorizedHandler?.();
    }
    throw new ApiError(detail, res.status);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  getNetworkInfo: () => request<{ lan_ip: string | null }>('/network-info'),
  login: (username: string, password: string) =>
    request<LoginResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  getMe: () => request<AuthUser>('/auth/me'),
  getServices: () => request<ServiceItem[]>('/services'),
  createService: (payload: { code: string; name: string; default_minutes: number }) =>
    request<ServiceItem>('/services', { method: 'POST', body: JSON.stringify(payload) }),
  updateService: (id: number, payload: { code?: string; name?: string; default_minutes?: number }) =>
    request<ServiceItem>(`/services/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  createToken: (payload: {
    service_id: number;
    priority?: boolean;
    priority_reason?: string;
    device_id?: string;
    walk_in?: boolean;
  }) => request<TokenDetail>('/tokens', { method: 'POST', body: JSON.stringify(payload) }),
  getToken: (id: number | string) => request<TokenDetail>(`/tokens/${id}`),
  cancelToken: (id: number | string) =>
    request<TokenDetail>(`/tokens/${id}/cancel`, { method: 'POST' }),
  reassignToken: (id: number | string, counter_id: number, reason: string) =>
    request<TokenDetail>(`/tokens/${id}/reassign`, {
      method: 'POST',
      body: JSON.stringify({ counter_id, reason }),
    }),
  tokenAction: (id: number | string, action: 'recall' | 'start' | 'complete' | 'no-show') =>
    request<TokenDetail>(`/tokens/${id}/${action}`, { method: 'POST' }),

  getCounters: () => request<CounterDetail[]>('/counters'),
  createCounter: (payload: {
    name: string;
    status: CounterStatus;
    speed_factor: number;
    service_ids: number[];
  }) => request<CounterDetail>('/counters', { method: 'POST', body: JSON.stringify(payload) }),
  patchCounter: (
    id: number,
    payload: {
      name?: string;
      status?: CounterStatus;
      speed_factor?: number;
      service_ids?: number[];
    }
  ) => request<CounterDetail>(`/counters/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  callNext: (counterId: number) =>
    request<{ token: TokenDetail | null; message: string }>(`/counters/${counterId}/next`, {
      method: 'POST',
    }),

  getDashboard: () => request<DashboardData>('/dashboard'),
  getHeatmap: () => request<HeatmapData>('/heatmap'),
  getPrediction: (tokenId: number | string) =>
    request<WaitTimePrediction>(`/predictions/${tokenId}`),
  getPredictionOverview: () => request<PredictionOverview>('/predictions/overview'),
  getForecast: () => request<ForecastData>('/forecast'),
  runSimulation: (payload: { num_customers: number; arrival_pattern: string; seed: number }) =>
    request<SimulationResult>('/simulate', { method: 'POST', body: JSON.stringify(payload) }),
  getDisplay: () => request<DisplayData>('/display'),
  getNoShowSettings: () => request<NoShowSettings>('/settings/no-show'),
  updateNoShowSettings: (grace_period_seconds: number) =>
    request<NoShowSettings>('/settings/no-show', {
      method: 'PATCH',
      body: JSON.stringify({ grace_period_seconds }),
    }),
  resetDemo: () => request<{ status: string; message: string }>('/demo/reset', { method: 'POST' }),

  getVapidPublicKey: () => request<VapidPublicKeyResponse>('/notifications/vapid-public-key'),
  getNotifications: (tokenId: number | string) =>
    request<NotificationListResponse>(`/notifications/${tokenId}`, {
      headers: customerHeaders(tokenId),
    }),
  markNotificationRead: (notificationId: number, tokenId: number | string) =>
    request<NotificationItem>(`/notifications/${notificationId}/read`, {
      method: 'PATCH',
      headers: customerHeaders(tokenId),
    }),
  markAllNotificationsRead: (tokenId: number | string) =>
    request<{ token_id: number; marked_read: number }>(`/notifications/read-all/${tokenId}`, {
      method: 'POST',
      headers: customerHeaders(tokenId),
    }),
  subscribePushNotifications: (payload: {
    token_id: number;
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }) =>
    request<{ subscribed: boolean; token_id: number }>('/notifications/subscribe', {
      method: 'POST',
      headers: customerHeaders(payload.token_id),
      body: JSON.stringify(payload),
    }),
  unsubscribePushNotifications: (tokenId: number, endpoint?: string) =>
    request<{ unsubscribed: boolean; deactivated: number }>('/notifications/subscribe', {
      method: 'DELETE',
      headers: customerHeaders(tokenId),
      body: JSON.stringify({ token_id: tokenId, endpoint }),
    }),
  getNotificationAnalytics: () => request<NotificationAnalytics>('/notifications/analytics'),
  getEligibleAds: (tokenId: number | string) =>
    request<AdvertisementCustomer[]>(`/advertisements/eligible?token_id=${encodeURIComponent(String(tokenId))}`),
  recordAdImpression: (advertisementId: number, tokenId: number, sessionId?: string) =>
    request<{ recorded: boolean; duplicate: boolean }>(`/advertisements/${advertisementId}/impressions`, {
      method: 'POST',
      headers: customerHeaders(tokenId),
      body: JSON.stringify({ token_id: tokenId, session_id: sessionId }),
    }),
  recordAdClick: (advertisementId: number, tokenId: number, sessionId?: string) =>
    request<{ recorded: boolean; duplicate: boolean }>(`/advertisements/${advertisementId}/clicks`, {
      method: 'POST',
      headers: customerHeaders(tokenId),
      body: JSON.stringify({ token_id: tokenId, session_id: sessionId }),
    }),
  getAdvertisements: () => request<Advertisement[]>('/admin/advertisements'),
  getAdAnalytics: () => request<AdAnalytics>('/admin/advertisements/analytics'),
  createAdvertisement: (payload: AdvertisementInput) =>
    request<Advertisement>('/admin/advertisements', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateAdvertisement: (id: number, payload: AdvertisementUpdateInput) =>
    request<Advertisement>(`/admin/advertisements/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  setAdvertisementStatus: (id: number, status: AdStatus) =>
    request<Advertisement>(`/admin/advertisements/${id}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),
  deleteAdvertisement: (id: number) =>
    request<void>(`/admin/advertisements/${id}`, { method: 'DELETE' }),
  approveAdvertisement: (id: number) =>
    request<Advertisement>(`/admin/advertisements/${id}/approve`, { method: 'POST' }),
  rejectAdvertisement: (id: number, reason: string) =>
    request<Advertisement>(`/admin/advertisements/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  // Bank Manager Ads
  getBankAdvertisements: () => request<Advertisement[]>('/advertisements'),
  createBankAdvertisement: (payload: AdvertisementInput) =>
    request<Advertisement>('/advertisements', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateBankAdvertisement: (id: number, payload: AdvertisementUpdateInput) =>
    request<Advertisement>(`/advertisements/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  submitBankAdvertisement: (id: number) =>
    request<Advertisement>(`/advertisements/${id}/submit`, { method: 'POST' }),
  setBankAdvertisementStatus: (id: number, status: AdStatus) =>
    request<Advertisement>(`/advertisements/${id}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),
  deleteBankAdvertisement: (id: number) =>
    request<void>(`/advertisements/${id}`, { method: 'DELETE' }),

  // Billing & Invoices
  getAdminBillingOverview: () => request<AdminBillingOverview>('/admin/billing/overview'),
  getAdminInvoices: () => request<AdvertisingInvoice[]>('/admin/billing/invoices'),
  updateBillingPricing: (payload: { cpm_rate: number; cpc_rate: number; tax_percent: number }) =>
    request<AdvertisingPricing>('/admin/billing/pricing', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  generateMonthlyInvoices: (payload: { billing_month: string; bank_id?: number }) =>
    request<{
      billing_month: string;
      generated_count: number;
      skipped_bank_ids: number[];
      invoices: AdvertisingInvoice[];
    }>('/admin/billing/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  markInvoicePaid: (
    invoiceId: number,
    payload: { transaction_id: string; paid_date?: string; notes?: string }
  ) =>
    request<AdvertisingInvoice>(`/admin/billing/invoices/${invoiceId}/mark-paid`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getBankBillingSummary: () => request<BankBillingSummary>('/billing/summary'),
  getBankInvoices: () => request<AdvertisingInvoice[]>('/billing/invoices'),
  downloadInvoicePdf: async (invoiceId: number, invoiceNumber: string) => {
    const token = getStoredAuthToken();
    const res = await fetch(`${API_BASE}/billing/invoices/${invoiceId}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new ApiError(`Unable to download invoice (${res.status})`, res.status);
    }
    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${invoiceNumber}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);
  },
};

export function usePolling<T>(fetcher: () => Promise<T>, intervalMs = 3000) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const dataRef = useRef<T | null>(null);
  const lastJsonRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const result = await fetcherRef.current();
      const nextJson = JSON.stringify(result);
      if (nextJson !== lastJsonRef.current) {
        lastJsonRef.current = nextJson;
        dataRef.current = result;
        setData(result);
      }
      setError(null);
      setOffline(false);
      setLastUpdated(new Date());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach server';
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        setError(msg);
      } else {
        setOffline(true);
        if (!dataRef.current) setError(msg);
      }
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!active) return;
      await refresh();
    };
    void run();
    const id = window.setInterval(() => {
      if (active) void refresh();
    }, intervalMs);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [intervalMs, refresh]);

  const updateData = useCallback((next: T | null | ((prev: T | null) => T | null)) => {
    setData((prev) => {
      const resolved = typeof next === 'function' ? (next as (p: T | null) => T | null)(prev) : next;
      dataRef.current = resolved;
      lastJsonRef.current = resolved === null ? null : JSON.stringify(resolved);
      return resolved;
    });
  }, []);

  return { data, loading, error, offline, lastUpdated, refresh, setData: updateData };
}

export function getOrCreateDeviceId(): string {
  const key = 'crowdguard_device_id';
  let existing = localStorage.getItem(key);
  if (!existing) {
    existing = `dev-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
    localStorage.setItem(key, existing);
  }
  return existing;
}
