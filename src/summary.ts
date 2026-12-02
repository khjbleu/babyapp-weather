import { summarizeCondition } from './mapping';
import type { DayWeather, HourPoint } from './types';

const round1 = (v: number): number => Math.round(v * 10) / 10;

/**
 * 시간별 자료로 하루 요약을 만든다. 최저/최고는 [override]가 있으면 그것(기상청 TMN/TMX)을 쓴다.
 * 대표 날씨나 기온을 정할 수 없으면 null.
 */
export function buildDay(
  date: string,
  hours: HourPoint[],
  override: { tMin?: number | null; tMax?: number | null } = {},
): DayWeather | null {
  const day = hours.filter((h) => h.date === date);
  const condition = summarizeCondition(day);
  if (condition == null) return null;

  const temps = day.map((h) => h.temp).filter((t): t is number => t != null && Number.isFinite(t));
  const tMin = override.tMin ?? (temps.length ? Math.min(...temps) : null);
  const tMax = override.tMax ?? (temps.length ? Math.max(...temps) : null);
  if (tMin == null || tMax == null) return null;

  const at = (hour: number): number | null => {
    const t = day.find((h) => h.hour === hour)?.temp;
    return t == null || !Number.isFinite(t) ? null : round1(t);
  };

  return {
    date,
    condition,
    t_min: round1(Math.min(tMin, tMax)),
    t_max: round1(Math.max(tMin, tMax)),
    t_am: at(8),
    t_pm: at(18),
    pm_grade: null, // TODO(Phase 1.5): 에어코리아 연동
  };
}
