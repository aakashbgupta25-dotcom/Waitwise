import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Clock, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import { api } from '../api/client';
import type { PredictionConfidence, TokenStatus, WaitTimePrediction } from '../types';

const CONFIDENCE_STYLES: Record<PredictionConfidence, string> = {
  High: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  Medium: 'border-amber-200 bg-amber-50 text-amber-800',
  Low: 'border-slate-200 bg-slate-100 text-slate-700',
};

export function WaitTimePrediction({
  tokenId,
  tokenStatus,
  counterId,
}: {
  tokenId: number | string;
  tokenStatus?: TokenStatus;
  counterId?: number | null;
}) {
  const [prediction, setPrediction] = useState<WaitTimePrediction | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const isTerminal =
    tokenStatus === 'completed' || tokenStatus === 'cancelled' || tokenStatus === 'no_show';

  const loadPrediction = useCallback(async () => {
    try {
      const data = await api.getPrediction(tokenId);
      setPrediction(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load wait prediction');
    } finally {
      setLoading(false);
    }
  }, [tokenId]);

  // Fetch immediately when tokenId, status, or counter assignment changes
  useEffect(() => {
    void loadPrediction();
  }, [loadPrediction, tokenStatus, counterId]);

  // Poll every 4s only while token is active (stop on completed/cancelled/no_show)
  useEffect(() => {
    if (isTerminal) return;
    const id = window.setInterval(() => {
      void loadPrediction();
    }, 4000);
    return () => window.clearInterval(id);
  }, [isTerminal, loadPrediction]);

  if (loading && !prediction) {
    return (
      <section
        aria-label="Wait time prediction loading"
        className="h-36 animate-pulse rounded-xl border border-[#E2E8F0] bg-white card-shadow"
      />
    );
  }

  if (error && !prediction) {
    return (
      <section className="rounded-xl border border-[#B91C1C]/30 bg-white p-4 card-shadow">
        <div className="flex items-center justify-between gap-2 text-sm text-[#B91C1C]">
          <span className="inline-flex items-center gap-2 font-medium">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </span>
          <button
            type="button"
            onClick={() => void loadPrediction()}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 text-xs font-semibold text-[#0F172A]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      </section>
    );
  }

  if (!prediction) return null;

  const updatedTime = new Date(
    prediction.last_updated + (prediction.last_updated.endsWith('Z') ? '' : 'Z')
  ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  return (
    <section
      aria-label="WaitWise Prediction"
      className="rounded-xl border border-[#E2E8F0] bg-white p-4 card-shadow"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#1D4ED8]">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Your Wait Time</span>
        </div>
        <span
          title="Data quality indicator based on historical and live-queue availability"
          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
            CONFIDENCE_STYLES[prediction.confidence] ?? CONFIDENCE_STYLES.Low
          }`}
        >
          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
          Data confidence: {prediction.confidence}
        </span>
      </div>

      {error && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-[#B91C1C]/30 bg-[#FEE2E2]/40 px-3 py-1.5 text-xs text-[#B91C1C]">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Refresh failed: {error}
          </span>
          <button
            type="button"
            onClick={() => void loadPrediction()}
            className="font-semibold underline"
          >
            Retry
          </button>
        </div>
      )}

      {!prediction.available || prediction.estimated_wait_minutes === null ? (
        <div className="mt-3 rounded-lg border border-[#B45309]/30 bg-[#FEF3C7]/60 p-3 text-sm text-[#B45309]">
          <div className="font-semibold">Prediction unavailable</div>
          <p className="mt-0.5 text-xs text-[#0F172A]">{prediction.explanation}</p>
        </div>
      ) : (
        <div className="mt-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="text-2xl font-extrabold tabular-nums text-[#0F172A]">
              {prediction.estimated_wait_minutes === 0
                ? '0 minutes'
                : prediction.estimated_wait_minutes === 1
                  ? 'Approximately 1 minute'
                  : `Approximately ${prediction.estimated_wait_minutes} minutes`}
            </div>
            {prediction.estimated_wait_min !== null &&
              prediction.estimated_wait_max !== null &&
              prediction.estimated_wait_minutes > 0 && (
                <span className="rounded-md bg-[#DBEAFE] px-2 py-0.5 text-xs font-semibold tabular-nums text-[#1D4ED8]">
                  Range: {prediction.estimated_wait_min}–{prediction.estimated_wait_max} min
                </span>
              )}
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#475569]">
            <span className="inline-flex items-center gap-1 font-medium text-[#0F172A]">
              <Users className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
              <span className="tabular-nums">{prediction.people_ahead}</span>{' '}
              {prediction.people_ahead === 1 ? 'person ahead' : 'people ahead'}
            </span>
            <span>{prediction.service_name}</span>
            {prediction.assigned_counter && (
              <span className="font-semibold text-[#0F172A]">
                Counter {prediction.assigned_counter}
              </span>
            )}
          </div>

          <p className="mt-2 text-xs text-[#475569]">{prediction.explanation}</p>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2.5 text-[11px] text-[#475569]">
        <span>Method: {prediction.prediction_method}</span>
        <span className="tabular-nums">Updated {updatedTime}</span>
      </div>
    </section>
  );
}
