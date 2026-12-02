// 날씨 코드 → 앱 코드(clear | partly | cloudy | rain | snow).

export type Condition = 'clear' | 'partly' | 'cloudy' | 'rain' | 'snow';

/** 기상청 SKY(1 맑음, 3 구름많음, 4 흐림) + PTY(0 없음, 1 비, 2 비/눈, 3 눈, 4 소나기). */
export function kmaToCondition(sky: number | null | undefined, pty: number | null | undefined): Condition | null {
  switch (pty) {
    case 1:
    case 2:
    case 4:
      return 'rain';
    case 3:
      return 'snow';
  }
  if (pty !== 0 && pty != null) return null;
  switch (sky) {
    case 1:
      return 'clear';
    case 3:
      return 'partly';
    case 4:
      return 'cloudy';
    default:
      return null;
  }
}

/** Open-Meteo WMO weather_code. */
export function wmoToCondition(code: number | null | undefined): Condition | null {
  if (code == null || !Number.isFinite(code)) return null;
  if (code === 0 || code === 1) return 'clear';
  if (code === 2) return 'partly';
  if (code === 3 || code === 45 || code === 48) return 'cloudy';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || (code >= 95 && code <= 99)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  return null;
}

const SEVERITY: Record<Condition, number> = { clear: 0, partly: 1, cloudy: 2, rain: 3, snow: 4 };

/**
 * 하루 대표 날씨. 낮 시간(06~21시)의 시간별 코드를 본다.
 * 비·눈이 한 시간이라도 있으면 더 많은 쪽(같으면 눈), 아니면 가장 잦은 하늘 상태(같으면 더 흐린 쪽).
 * 낮 시간 자료가 없으면 하루 전체를 본다.
 */
export function summarizeCondition(hours: { hour: number; condition: Condition | null }[]): Condition | null {
  const valid = hours.filter((h): h is { hour: number; condition: Condition } => h.condition != null);
  const day = valid.filter((h) => h.hour >= 6 && h.hour <= 21);
  const pool = day.length > 0 ? day : valid;
  if (pool.length === 0) return null;

  const counts: Record<Condition, number> = { clear: 0, partly: 0, cloudy: 0, rain: 0, snow: 0 };
  for (const h of pool) counts[h.condition]++;

  if (counts.rain + counts.snow > 0) return counts.snow >= counts.rain ? 'snow' : 'rain';

  let best: Condition = 'clear';
  for (const c of ['clear', 'partly', 'cloudy'] as Condition[]) {
    if (counts[c] > counts[best] || (counts[c] === counts[best] && SEVERITY[c] > SEVERITY[best])) best = c;
  }
  return best;
}
