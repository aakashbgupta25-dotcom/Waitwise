import { useEffect, useRef } from 'react';
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
  type ChartConfiguration,
} from 'chart.js';

Chart.register(
  BarController,
  BarElement,
  CategoryScale,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
  Legend,
  Filler
);

export function ChartCanvas({
  config,
  heightClass = 'h-64',
}: {
  config: ChartConfiguration;
  heightClass?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart | null>(null);
  const chartTypeRef = useRef<ChartConfiguration['type'] | null>(null);
  const lastDataSigRef = useRef<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const mergedOptions: ChartConfiguration['options'] = {
      ...config.options,
      animation: false,
    };

    const nextSig = JSON.stringify({ type: config.type, data: config.data });

    if (!chartRef.current || chartTypeRef.current !== config.type) {
      if (chartRef.current) {
        chartRef.current.destroy();
      }
      chartTypeRef.current = config.type;
      lastDataSigRef.current = nextSig;
      chartRef.current = new Chart(canvas, {
        ...config,
        options: mergedOptions,
      });
      return;
    }

    if (nextSig !== lastDataSigRef.current) {
      lastDataSigRef.current = nextSig;
      chartRef.current.data = config.data;
      chartRef.current.options = mergedOptions;
      chartRef.current.update('none');
    }
  }, [config]);

  useEffect(() => {
    return () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
        chartTypeRef.current = null;
        lastDataSigRef.current = null;
      }
    };
  }, []);

  return (
    <div className={`relative w-full ${heightClass}`}>
      <canvas ref={canvasRef} />
    </div>
  );
}
