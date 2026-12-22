import { useEffect, useState } from 'react';

/** Seasonal window for the optional winter snow layer. */
export const WINTER_SNOW_START = Date.UTC(2026, 11, 21);
export const WINTER_SNOW_END = Date.UTC(2027, 1, 3);

export function isWinterSnowSeason(now = Date.now()): boolean {
  return now >= WINTER_SNOW_START && now < WINTER_SNOW_END;
}

/** Keeps the single-canvas snow layer lightweight across standard and 4K displays. */
export function computeWinterFlakeCount(width: number, height: number): number {
  if (width <= 0 || height <= 0) return 0;
  return Math.max(28, Math.min(64, Math.round((width * height) / 14_500)));
}

export function useWinterSnowSeason() {
  const [active, setActive] = useState(isWinterSnowSeason);
  useEffect(() => {
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      const now = Date.now();
      const current = isWinterSnowSeason(now);
      setActive(current);
      const boundary = current ? WINTER_SNOW_END : WINTER_SNOW_START;
      if (boundary > now) {
        timer = window.setTimeout(refresh, Math.min(boundary - now, 86_400_000));
      }
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return active;
}
