// 한국 표준시(UTC+9, 서머타임 없음) 도우미.

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export interface KstParts {
  date: string; // YYYY-MM-DD
  hour: number;
  minute: number;
}

export function kstParts(now: Date): KstParts {
  const k = new Date(now.getTime() + KST_OFFSET_MS);
  return {
    date: k.toISOString().slice(0, 10),
    hour: k.getUTCHours(),
    minute: k.getUTCMinutes(),
  };
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** a - b (일). */
export function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
}

export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export const compact = (date: string): string => date.replaceAll('-', '');
