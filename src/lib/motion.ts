import { useEffect, useRef, useState } from 'react';

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Animates a number towards `value` with an ease-out curve. */
export function useCountUp(value: number, duration = 900): number {
  const [shown, setShown] = useState(prefersReducedMotion() ? value : 0);
  const from = useRef(shown);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setShown(value);
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 4);
      const v = a + (value - a) * eased;
      from.current = v;
      setShown(v);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);

  return shown;
}

/** Cycles through `count` items every `interval` ms. */
export function useCycle(count: number, interval = 2800): number {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (count < 2 || prefersReducedMotion()) return;
    const t = setInterval(() => setI((n) => (n + 1) % count), interval);
    return () => clearInterval(t);
  }, [count, interval]);
  return count ? i % count : 0;
}

/** Animates a list of numbers (same length, same order) towards `values`; starts from zero for a draw-in. */
export function useTweenList(values: number[], duration = 800): number[] {
  const [shown, setShown] = useState<number[]>(() => (prefersReducedMotion() ? values : values.map(() => 0)));
  const from = useRef(shown);
  const key = values.join('|');

  useEffect(() => {
    if (prefersReducedMotion()) {
      from.current = values;
      setShown(values);
      return;
    }
    const start = performance.now();
    const a = from.current.length === values.length ? from.current : values.map(() => 0);
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const v = values.map((x, i) => a[i] + (x - a[i]) * e);
      from.current = v;
      setShown(v);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [key, duration]);

  return shown;
}
