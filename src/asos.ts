// 기상청 지상(종관, ASOS) 일자료: 지난 날씨. 관측소별로 기간을 한 번에 받는다(전날까지 제공).
import type { Condition } from './mapping';
import { compact } from './time';
import { type DayWeather, type FetchFn, UpstreamError, networkDetail } from './types';

export const ASOS_URL = 'https://apis.data.go.kr/1360000/AsosDalyInfoService/getWthrDataList';

export interface AsosItem {
  tm?: string; // YYYY-MM-DD
  minTa?: string;
  maxTa?: string;
  sumRn?: string; // 일강수량(mm)
  avgTca?: string; // 평균 전운량(1/10)
  ddMefs?: string; // 일 최심신적설(cm)
}

export async function fetchAsosDays(
  fetchFn: FetchFn,
  serviceKey: string,
  stnId: number,
  start: string,
  end: string,
): Promise<AsosItem[]> {
  const params = new URLSearchParams({
    serviceKey,
    pageNo: '1',
    numOfRows: '999',
    dataType: 'JSON',
    dataCd: 'ASOS',
    dateCd: 'DAY',
    startDt: compact(start),
    endDt: compact(end),
    stnIds: String(stnId),
  });
  let res: Response;
  try {
    res = await fetchFn(`${ASOS_URL}?${params.toString()}`, { signal: AbortSignal.timeout(20000) });
  } catch (e) {
    throw new UpstreamError('asos', `network ${networkDetail(e)}`, true);
  }
  if (!res.ok) throw new UpstreamError('asos', `http ${res.status}`);
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new UpstreamError('asos', 'non-json body (키 오류일 수 있음)');
  }
  const response = (body as { response?: { header?: { resultCode?: string; resultMsg?: string }; body?: { items?: { item?: AsosItem[] } } } })
    .response;
  const code = response?.header?.resultCode;
  // 03 = 자료 없음(아직 집계 전 등)
  if (code === '03') return [];
  if (code !== '00') throw new UpstreamError('asos', `resultCode ${code ?? 'missing'} ${response?.header?.resultMsg ?? ''}`.trim());
  return response?.body?.items?.item ?? [];
}

const num = (s: string | undefined): number | null => {
  if (s == null || s.trim() === '') return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
};

/**
 * 관측 하루 → 앱의 날씨. 비(눈)는 강수량 0.5mm 이상, 새로 쌓인 눈이 있으면 눈.
 * 아니면 평균 전운량: 0~5 맑음, 6~8 구름 많음, 9~10 흐림(기상청 하늘 상태 기준).
 */
export function asosToDay(it: AsosItem): DayWeather | null {
  const date = it.tm?.slice(0, 10);
  const lo = num(it.minTa);
  const hi = num(it.maxTa);
  if (!date || lo == null || hi == null) return null;
  const rain = num(it.sumRn) ?? 0;
  const newSnow = num(it.ddMefs) ?? 0;
  const cloud = num(it.avgTca);
  let condition: Condition;
  if (newSnow > 0) condition = 'snow';
  else if (rain >= 0.5) condition = 'rain';
  else if (cloud == null) condition = 'partly';
  else if (cloud <= 5) condition = 'clear';
  else if (cloud <= 8) condition = 'partly';
  else condition = 'cloudy';
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return { date, condition, t_min: r1(Math.min(lo, hi)), t_max: r1(Math.max(lo, hi)), t_am: null, t_pm: null, pm_grade: null };
}
