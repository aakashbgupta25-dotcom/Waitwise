import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function QrCodeBox({
  url,
  size = 128,
  dark = false,
}: {
  url: string;
  size?: number;
  dark?: boolean;
}) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(url, {
      width: size * 2,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: dark
        ? { dark: '#0B1220', light: '#FFFFFF' }
        : { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((src) => {
        if (active) setDataUrl(src);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [url, size, dark]);

  return (
    <div className="inline-flex shrink-0 items-center justify-center rounded-xl bg-white p-2 shadow-sm">
      {dataUrl ? (
        <img
          src={dataUrl}
          width={size}
          height={size}
          alt={`QR code for ${url}`}
          className="block rounded"
          style={{ width: size, height: size }}
        />
      ) : (
        <div
          style={{ width: size, height: size }}
          className="animate-pulse rounded bg-slate-100"
        />
      )}
    </div>
  );
}
