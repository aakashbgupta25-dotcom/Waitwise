import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Building2, CreditCard, Landmark, Megaphone, PiggyBank, TrendingUp } from 'lucide-react';
import { STRINGS } from '../i18n/en';
import type { AdCategory, AdvertisementCustomer } from '../types';

const CATEGORY_ICONS: Record<AdCategory, typeof Megaphone> = {
  savings: PiggyBank,
  fixed_deposit: Landmark,
  credit_card: CreditCard,
  loan: TrendingUp,
  bank_service: Building2,
};

export function SponsoredAdCard({
  ad,
  onOpen,
  onVisibleImpression,
}: {
  ad: AdvertisementCustomer;
  onOpen: (ad: AdvertisementCustomer) => void;
  onVisibleImpression?: (ad: AdvertisementCustomer) => void;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const cardRef = useRef<HTMLElement | null>(null);
  const onVisibleRef = useRef(onVisibleImpression);
  onVisibleRef.current = onVisibleImpression;
  const reportedRef = useRef(false);

  useEffect(() => {
    reportedRef.current = false;
    setImageFailed(false);
  }, [ad.id, ad.image_url]);

  useEffect(() => {
    const el = cardRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    let timer: number | null = null;
    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
          if (!reportedRef.current && timer === null) {
            timer = window.setTimeout(() => {
              timer = null;
              if (!reportedRef.current) {
                reportedRef.current = true;
                onVisibleRef.current?.(ad);
              }
            }, 1000);
          }
        } else {
          clearTimer();
        }
      },
      { threshold: [0.5] }
    );

    observer.observe(el);
    return () => {
      clearTimer();
      observer.disconnect();
    };
  }, [ad]);

  const Icon = CATEGORY_ICONS[ad.category] ?? Megaphone;
  const imageUrl = ad.image_url;

  return (
    <article
      ref={cardRef}
      className="overflow-hidden rounded-2xl border border-[#BFDBFE] bg-white card-shadow"
    >
      <div className="bg-gradient-to-r from-[#EFF6FF] via-white to-[#ECFEFF] px-4 pt-3">
        <span className="inline-flex items-center gap-1 rounded-full bg-[#1D4ED8] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-white">
          <Megaphone className="h-3 w-3" aria-hidden="true" />
          {STRINGS.ads.sponsored}
        </span>
      </div>

      {imageUrl && !imageFailed ? (
        <img
          src={imageUrl}
          alt={ad.title}
          className="h-36 w-full object-cover"
          loading="lazy"
          onError={() => setImageFailed(true)}
        />
      ) : (
        <div className="flex h-28 items-center gap-3 bg-gradient-to-r from-[#DBEAFE] to-[#E0F2FE] px-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#1D4ED8] shadow-sm">
            <Icon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#1D4ED8]">
              {STRINGS.ads.categoryLabels[ad.category]}
            </p>
            <p className="mt-0.5 truncate text-xs font-medium text-[#475569]">
              {STRINGS.ads.sponsored} · {STRINGS.ads.advertisement}
            </p>
          </div>
        </div>
      )}

      <div className="p-4">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#1D4ED8]">
          {STRINGS.ads.categoryLabels[ad.category]}
        </p>
        <h3 className="mt-1 text-base font-bold leading-snug text-[#0F172A]">{ad.title}</h3>
        <p className="mt-1 text-xs leading-relaxed text-[#475569]">{ad.description}</p>
        <a
          href={ad.destination_url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => {
            event.preventDefault();
            onOpen(ad);
          }}
          className="mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#1E40AF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2"
          aria-label={`${ad.title} — ${STRINGS.ads.learnMore} (Sponsored advertisement)`}
        >
          {STRINGS.ads.learnMore}
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </div>
    </article>
  );
}