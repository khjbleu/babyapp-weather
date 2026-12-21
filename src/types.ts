import type { Condition } from './mapping';

export type Source = 'kma' | 'asos';

/** 앱이 읽는 하루 날씨(앱 WeatherDay.fromJson 과 같은 모양). */
export interface DayWeather {
  date: string; // YYYY-MM-DD (KST)
  condition: Condition;
  t_min: number;
  t_max: number;
  t_am: number | null; // 08시
  t_pm: number | null; // 18시
  pm_grade: number | null;
}

/** forecast/<지역 코드>.json */
export interface ForecastFile {
  region: string;
  source: Source;
  today: DayWeather;
  tomorrow: DayWeather;
  updated_at: string; // ISO 8601
}

/** history/<지역 코드>/<연도>.json : 날짜 → 하루 날씨 */
export type HistoryFile = Record<string, DayWeather & { source: Source }>;

/** 시간별 한 칸(KST). */
export interface HourPoint {
  date: string;
  hour: number;
  temp: number | null;
  condition: Condition | null;
}

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export class UpstreamError extends Error {
  constructor(
    public readonly source: string,
    message: string,
    /** 연결 자체가 안 됨(응답을 못 받음). 연달아 나면 작업을 일찍 멈춘다. */
    public readonly network = false,
  ) {
    super(`${source}: ${message}`);
  }
}

/** fetch 가 던진 오류를 한 줄로: 이름과 원인 코드(예: TypeError UND_ERR_CONNECT_TIMEOUT). 주소의 쿼리(인증키)는 지운다. */
export function networkDetail(e: unknown): string {
  const err = e as { name?: string; cause?: unknown };
  const parts = [err?.name ?? 'Error'];
  let c = err?.cause as { code?: string; name?: string; message?: string; errors?: unknown[] } | undefined;
  if (c && !c.code && Array.isArray(c.errors) && c.errors.length > 0) c = c.errors[0] as typeof c;
  if (c) {
    if (c.code) parts.push(c.code);
    else if (c.name) parts.push(c.name);
    if (c.message) parts.push(`(${c.message.replace(/\?\S*/g, '').slice(0, 100)})`);
  }
  return parts.join(' ');
}
