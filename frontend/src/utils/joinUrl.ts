import { useEffect, useState } from 'react';
import { api } from '../api/client';

const CUSTOM_ORIGIN_KEY = 'crowdguard_public_origin';

function isLocalhostHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

export function useJoinUrl() {
  const [customOrigin, setCustomOriginState] = useState<string>(() => {
    return localStorage.getItem(CUSTOM_ORIGIN_KEY) ?? '';
  });
  const [lanIp, setLanIp] = useState<string | null>(null);

  useEffect(() => {
    if (!isLocalhostHost(window.location.hostname)) return;
    api
      .getNetworkInfo()
      .then((res) => {
        if (res.lan_ip) setLanIp(res.lan_ip);
      })
      .catch(() => {
        // ignore if offline
      });
  }, []);

  const setCustomOrigin = (val: string) => {
    const cleaned = val.trim().replace(/\/+$/, '');
    if (cleaned) {
      localStorage.setItem(CUSTOM_ORIGIN_KEY, cleaned);
    } else {
      localStorage.removeItem(CUSTOM_ORIGIN_KEY);
    }
    setCustomOriginState(cleaned);
  };

  let baseOrigin = window.location.origin;
  if (customOrigin) {
    baseOrigin = customOrigin;
  } else if (isLocalhostHost(window.location.hostname) && lanIp) {
    const port = window.location.port ? `:${window.location.port}` : '';
    baseOrigin = `${window.location.protocol}//${lanIp}${port}`;
  }

  return {
    joinUrl: `${baseOrigin}/join`,
    isLanResolved: Boolean(customOrigin || !isLocalhostHost(window.location.hostname) || lanIp),
    customOrigin,
    setCustomOrigin,
  };
}
