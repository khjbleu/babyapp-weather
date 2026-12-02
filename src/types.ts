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
  ) {
    super(`${source}: ${message}`);
  }
}
