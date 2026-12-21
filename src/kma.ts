// 기상청 단기예보(VilageFcst) 조회와 하루 요약.
import { kmaToCondition } from './mapping';
import { buildDay } from './summary';
import { addDays, compact, kstParts } from './time';
import { type DayWeather, type FetchFn, type HourPoint, UpstreamError, networkDetail } from './types';

export const KMA_URL = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst';

const BASE_HOURS = [2, 5, 8, 11, 14, 17, 20, 23];

/** 지금 받을 수 있는 가장 최근 발표(발표 후 15분부터 제공된다고 본다). */
export function latestBase(now: Date): { baseDate: string; baseTime: string } {
  const k = kstParts(now);
  const minutes = k.hour * 60 + k.minute - 15;
  const ready = BASE_HOURS.filter((h) => h * 60 <= minutes);
  if (ready.length === 0) return { baseDate: compact(addDays(k.date, -1)), baseTime: '2300' };
  return { baseDate: compact(k.date), baseTime: `${String(ready[ready.length - 1]).padStart(2, '0')}00` };
}

/**
 * 오늘 하루(최저기온 TMN·08시 포함)가 다 들어 있는 발표: 오늘 02시(02:15 이후), 그 전엔 전날 23시.
 * 이 발표로 오늘을 한 번 만들어 두고, 내일은 최신 발표로 계속 고친다.
 */
export function morningBase(now: Date): { baseDate: string; baseTime: string } {
  const k = kstParts(now);
  if (k.hour > 2 || (k.hour === 2 && k.minute >= 15)) return { baseDate: compact(k.date), baseTime: '0200' };
  return { baseDate: compact(addDays(k.date, -1)), baseTime: '2300' };
}

export interface KmaItem {
  category: string;
  fcstDate: string; // YYYYMMDD
  fcstTime: string; // HHmm
  fcstValue: string;
}

export async function fetchKmaItems(
  fetchFn: FetchFn,
  serviceKey: string,
  grid: { nx: number; ny: number },
  base: { baseDate: string; baseTime: string },
): Promise<KmaItem[]> {
  const params = new URLSearchParams({
    serviceKey,
    pageNo: '1',
    numOfRows: '1500',
    dataType: 'JSON',
    base_date: base.baseDate,
    base_time: base.baseTime,
    nx: String(grid.nx),
    ny: String(grid.ny),
  });
  let res: Response;
  try {
    res = await fetchFn(`${KMA_URL}?${params.toString()}`, { signal: AbortSignal.timeout(15000) });
  } catch (e) {
    throw new UpstreamError('kma', `network ${networkDetail(e)}`, true);
  }
  if (!res.ok) throw new UpstreamError('kma', `http ${res.status}`);
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new UpstreamError('kma', 'non-json body (키 오류일 수 있음)');
  }
  const response = (body as { response?: { header?: { resultCode?: string; resultMsg?: string }; body?: { items?: { item?: KmaItem[] } } } })
    .response;
  const code = response?.header?.resultCode;
  if (code !== '00') throw new UpstreamError('kma', `resultCode ${code ?? 'missing'} ${response?.header?.resultMsg ?? ''}`.trim());
  return response?.body?.items?.item ?? [];
}

/** 발표 자료에서 [date] 하루를 만든다. 그날 자료가 모자라면 null. */
export function dayFromItems(items: KmaItem[], date: string): DayWeather | null {
  type Slot = { tmp?: number; sky?: number; pty?: number };
  const slots = new Map<string, Slot>();
  let tmn: number | undefined;
  let tmx: number | undefined;
  const want = compact(date);
  for (const it of items) {
    if (it.fcstDate !== want) continue;
    const v = Number(it.fcstValue);
    if (!Number.isFinite(v)) continue;
    const slot = slots.get(it.fcstTime) ?? {};
    switch (it.category) {
      case 'TMP':
        slot.tmp = v;
        break;
      case 'SKY':
        slot.sky = v;
        break;
      case 'PTY':
        slot.pty = v;
        break;
      case 'TMN':
        tmn = v;
        break;
      case 'TMX':
        tmx = v;
        break;
    }
    slots.set(it.fcstTime, slot);
  }
  const hours: HourPoint[] = [...slots].map(([time, s]) => ({
    date,
    hour: Number(time.slice(0, 2)),
    temp: s.tmp ?? null,
    condition: kmaToCondition(s.sky, s.pty),
  }));
  return buildDay(date, hours, { tMin: tmn, tMax: tmx });
}
