import { useEffect, useState } from 'react';
import { api } from '../api/client';

export type QrMode = 'lan' | 'public';

const CUSTOM_ORIGIN_KEY = 'waitwise_public_origin';
const QR_MODE_KEY = 'waitwise_qr_mode';

function isLocalhostHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

function isPrivateIpHost(hostname: string): boolean {
  return (
    hostname.startsWith('10.') ||
    hostname.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname)
  );
}

function getDefaultMode(): QrMode {
  const saved = localStorage.getItem(QR_MODE_KEY);
  if (saved === 'lan' || saved === 'public') return saved;
  const host = window.location.hostname;
  return isLocalhostHost(host) || isPrivateIpHost(host) ? 'lan' : 'public';
}

export function useJoinUrl() {
  const [mode, setModeState] = useState<QrMode>(getDefaultMode);
  const [customOrigin, setCustomOriginState] = useState<string>(() => {
    return (
      localStorage.getItem(CUSTOM_ORIGIN_KEY) ??
      localStorage.getItem('crowdguard_public_origin') ??
      ''
    );
  });
  const [lanIp, setLanIp] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== 'lan') return;
    api
      .getNetworkInfo()
      .then((res) => {
        if (res.lan_ip) setLanIp(res.lan_ip);
      })
      .catch(() => {
        // ignore if offline or blocked
      });
  }, [mode]);

  const setMode = (next: QrMode) => {
    localStorage.setItem(QR_MODE_KEY, next);
    setModeState(next);
  };

  const setCustomOrigin = (val: string) => {
    const cleaned = val.trim().replace(/\/+$/, '');
    if (cleaned) {
      localStorage.setItem(CUSTOM_ORIGIN_KEY, cleaned);
    } else {
      localStorage.removeItem(CUSTOM_ORIGIN_KEY);
    }
    setCustomOriginState(cleaned);
  };

  const host = window.location.hostname;
  const envPublicUrl = (import.meta.env.VITE_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');

  let baseOrigin = window.location.origin;
  let isResolved = true;

  if (mode === 'lan') {
    if (isPrivateIpHost(host)) {
      baseOrigin = window.location.origin;
    } else if (lanIp) {
      const port = isLocalhostHost(host)
        ? window.location.port
          ? `:${window.location.port}`
          : ''
        : ':5173';
      baseOrigin = `http://${lanIp}${port}`;
    } else {
      isResolved = false;
    }
  } else {
    // Public mode: use custom URL, VITE_PUBLIC_APP_URL, or deployed origin (when not localhost/LAN IP)
    if (customOrigin) {
      baseOrigin = customOrigin;
    } else if (envPublicUrl) {
      baseOrigin = envPublicUrl;
    } else if (!isLocalhostHost(host) && !isPrivateIpHost(host)) {
      baseOrigin = window.location.origin;
    } else {
      isResolved = false;
    }
  }

  return {
    joinUrl: `${baseOrigin}/join`,
    mode,
    setMode,
    isResolved,
    lanIp,
    customOrigin,
    setCustomOrigin,
  };
}
