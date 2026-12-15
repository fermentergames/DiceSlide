export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function easeOutCubic(t: number): number {
  const c = clamp01(t);
  return 1 - Math.pow(1 - c, 3);
}

export function easeOutBack(t: number): number {
  const c = clamp01(t);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2);
}

export function progressBetween(now: number, start: number, duration: number, instant = false): number {
  if (instant || duration <= 0) {
    return 1;
  }
  return clamp01((now - start) / duration);
}

export interface IdleSquish {
  scaleX: number;
  scaleY: number;
  lift: number;
}

export function idleSquish(
  now: number,
  period: number,
  phaseOffset: number,
  amount: number,
  reducedMotion = false,
): IdleSquish {
  if (reducedMotion || period <= 0 || amount <= 0) {
    return { scaleX: 1, scaleY: 1, lift: 0 };
  }
  const wrapped = (((now + phaseOffset) % period) + period) % period;
  const wave = Math.sin((wrapped / period) * Math.PI * 2);
  const squash = wave * amount;
  const stretch = Math.max(0, -wave);
  return {
    scaleX: 1 + squash,
    scaleY: 1 - squash,
    lift: stretch * stretch,
  };
}
