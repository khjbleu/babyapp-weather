// GitHub Actions 에서 도는 작업. 결과는 siteDir(Pages 로 공개되는 data 브랜치)에 JSON 으로 쓴다.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { asosToDay, fetchAsosDays } from './asos';
import { dayFromItems, fetchKmaItems, type KmaItem, latestBase, morningBase } from './kma';
import type { RegionInfo } from './regions';
import { addDays, kstParts } from './time';
import { type DayWeather, type FetchFn, type ForecastFile, type HistoryFile, UpstreamError } from './types';

export interface JobDeps {
  fetchFn: FetchFn;
  serviceKey: string;
  regions: RegionInfo[];
  siteDir: string;
  now: Date;
  concurrency?: number;
  log?: (msg: string) => void;
}

function readJson<T>(path: string): T | null {
  try {
    return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value)}\n`);
}

/** 동시에 [n]개씩. stop() 이 참이면 남은 일은 시작하지 않는다. */
async function pool<T>(items: T[], n: number, work: (item: T) => Promise<void>, stop: () => boolean = () => false): Promise<void> {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length && !stop()) await work(items[i++]);
    }),
  );
}

/** 연결 실패가 한 번도 성공 없이 [limit]번 이어지면 끊는다(그 실행 서버에서 기상청에 닿지 않는 경우: 남은 호출도 다 10초씩 기다리다 실패). */
export const NETWORK_BREAK_AFTER = 8;
function breaker(limit = NETWORK_BREAK_AFTER) {
  let streak = 0;
  let succeeded = false;
  let open = false;
  return {
    get open() {
      return open;
    },
    ok() {
      succeeded = true;
      streak = 0;
    },
    fail(e: unknown) {
      if (!(e instanceof UpstreamError && e.network)) {
        streak = 0;
        return;
      }
      if (!succeeded && ++streak >= limit) open = true;
    },
  };
}

type StoredForecast = ForecastFile & { today_base?: string; tomorrow_base?: string };

export interface ForecastReport {
  grids: number;
  ok: number;
  /** 이미 최신 발표로 만들어 둬서 건너뛴 격자(1시간마다 확인할 때 대부분). */
  skipped: number;
  failed: number;
  calls: number;
  errors: string[];
  /** 연결 실패가 이어져 남은 격자를 부르지 않고 멈췄다(멈춘 격자도 failed 에 센다). */
  aborted?: boolean;
}

/**
 * 예보: 격자마다 오늘(아침 발표, 하루 한 번)과 내일(최신 발표)을 받아 지역별 파일로 쓴다.
 * 실패한 격자는 이전 파일을 그대로 둔다.
 */
export async function runForecast(d: JobDeps): Promise<ForecastReport> {
  const today = kstParts(d.now).date;
  const tomorrow = addDays(today, 1);
  const morning = morningBase(d.now);
  const latest = latestBase(d.now);
  const morningKey = `${morning.baseDate} ${morning.baseTime}`;
  const sameBase = morningKey === `${latest.baseDate} ${latest.baseTime}`;

  const byGrid = new Map<string, RegionInfo[]>();
  for (const r of d.regions) {
    const k = `${r.nx},${r.ny}`;
    byGrid.set(k, [...(byGrid.get(k) ?? []), r]);
  }
  const latestKey = `${latest.baseDate} ${latest.baseTime}`;
  const report: ForecastReport = { grids: byGrid.size, ok: 0, skipped: 0, failed: 0, calls: 0, errors: [] };
  const brk = breaker();

  await pool([...byGrid.values()], d.concurrency ?? 4, async (group) => {
    const g = { nx: group[0].nx, ny: group[0].ny };
    const prev = readJson<StoredForecast>(`${d.siteDir}/forecast/${group[0].code}.json`);
    // 새 발표가 없으면 부르지 않는다(1시간마다 확인해도 호출은 발표 때만).
    if (prev?.today?.date === today && prev.today_base === morningKey && prev.tomorrow_base === latestKey) {
      report.skipped++;
      return;
    }
    try {
      let todayDay: DayWeather | null = null;
      let todayBase = morningKey;
      let morningItems: KmaItem[] | null = null;
      if (prev?.today?.date === today && prev.today_base === morningKey) {
        todayDay = prev.today; // 이미 오늘 아침 발표로 만들어 둠
      } else {
        report.calls++;
        morningItems = await fetchKmaItems(d.fetchFn, d.serviceKey, g, morning);
        todayDay = dayFromItems(morningItems, today);
      }
      let latestItems: KmaItem[];
      if (sameBase && morningItems) {
        latestItems = morningItems;
      } else {
        report.calls++;
        latestItems = await fetchKmaItems(d.fetchFn, d.serviceKey, g, latest);
      }
      const tomorrowDay = dayFromItems(latestItems, tomorrow);
      if (!todayDay) {
        // 아침 발표가 비면 최신 발표의 남은 시간으로라도
        todayDay = dayFromItems(latestItems, today) ?? (prev?.today?.date === today ? prev.today : null);
        todayBase = '';
      }
      if (!todayDay || !tomorrowDay) throw new Error('incomplete forecast');
      const updated_at = d.now.toISOString();
      for (const r of group) {
        const file: StoredForecast = {
          region: r.code,
          source: 'kma',
          today: todayDay,
          tomorrow: tomorrowDay,
          updated_at,
          today_base: todayBase,
          tomorrow_base: latestKey,
        };
        writeJson(`${d.siteDir}/forecast/${r.code}.json`, file);
      }
      report.ok++;
      brk.ok();
    } catch (e) {
      report.failed++;
      brk.fail(e);
      if (report.errors.length < 5) report.errors.push(`${g.nx},${g.ny}: ${(e as Error).message}`);
    }
  }, () => brk.open);
  if (brk.open) {
    report.aborted = true;
    report.failed = report.grids - report.ok - report.skipped;
    report.errors.push(`연결 실패 ${NETWORK_BREAK_AFTER}번 연속: 남은 격자는 부르지 않음`);
  }
  writeJson(`${d.siteDir}/status/forecast.json`, { at: d.now.toISOString(), ...report });
  d.log?.(
    `forecast: ${report.ok} new, ${report.skipped} up-to-date / ${report.grids}, ${report.calls} calls, failed ${report.failed} ${report.errors.join(' | ')}`,
  );
  return report;
}

/**
 * 예보 회차를 어떻게 끝낼지.
 * retry: 기상청에 한 번도 연결되지 않아 일찍 멈췄고, 새 실행 서버에 넘길 수 있다([handoff]).
 * fail: 절반 넘게 실패(키·서비스 문제 알림). 받은 만큼은 이미 썼다.
 */
export function forecastOutcome(r: ForecastReport, handoff: boolean): 'ok' | 'retry' | 'fail' {
  if (r.aborted && handoff) return 'retry';
  return r.ok + r.skipped === 0 || r.failed > r.grids / 2 ? 'fail' : 'ok';
}

export interface HistoryReport {
  stationsTried: number;
  stationsFailed: number;
  regionDays: number;
  errors: string[];
  /** 연결 실패가 이어져 남은 관측소를 부르지 않고 멈췄다. */
  aborted?: boolean;
}

/**
 * 지난 날씨: 어제까지 [days]일을 관측소별로 한 번에 받아 지역별 연도 파일에 합친다.
 * 가장 가까운 관측소에 그날 자료가 없으면 다음으로 가까운 관측소를 쓴다.
 */
export async function runHistory(d: JobDeps & { days: number }): Promise<HistoryReport> {
  const end = addDays(kstParts(d.now).date, -1);
  const start = addDays(end, -(d.days - 1));
  const cache = new Map<number, Promise<Map<string, DayWeather>>>();
  const report: HistoryReport = { stationsTried: 0, stationsFailed: 0, regionDays: 0, errors: [] };
  const brk = breaker();

  const station = (id: number) => {
    let p = cache.get(id);
    if (!p && brk.open) return Promise.resolve(new Map<string, DayWeather>());
    if (!p) {
      report.stationsTried++;
      p = fetchAsosDays(d.fetchFn, d.serviceKey, id, start, end)
        .then((items) => {
          const m = new Map<string, DayWeather>();
          for (const it of items) {
            const day = asosToDay(it);
            if (day) m.set(day.date, day);
          }
          brk.ok();
          return m;
        })
        .catch((e: Error) => {
          report.stationsFailed++;
          brk.fail(e);
          if (report.errors.length < 5) report.errors.push(`${id}: ${e.message}`);
          return new Map<string, DayWeather>();
        });
      cache.set(id, p);
    }
    return p;
  };

  // 가장 가까운 관측소부터 미리 받는다.
  await pool([...new Set(d.regions.map((r) => r.stations[0]))], d.concurrency ?? 3, async (id) => {
    await station(id);
  }, () => brk.open);
  if (brk.open) {
    report.aborted = true;
    report.errors.push(`연결 실패 ${NETWORK_BREAK_AFTER}번 연속: 남은 관측소는 부르지 않음`);
  }

  const dates: string[] = [];
  for (let x = start; x <= end; x = addDays(x, 1)) dates.push(x);

  for (const r of d.regions) {
    const byYear = new Map<string, HistoryFile>();
    for (const date of dates) {
      let found: DayWeather | undefined;
      for (const id of r.stations) {
        found = (await station(id)).get(date);
        if (found) break;
      }
      if (!found) continue;
      const year = date.slice(0, 4);
      if (!byYear.has(year)) {
        byYear.set(year, readJson<HistoryFile>(`${d.siteDir}/history/${r.code}/${year}.json`) ?? {});
      }
      byYear.get(year)![date] = { ...found, source: 'asos' };
      report.regionDays++;
    }
    for (const [year, file] of byYear) {
      const sorted = Object.fromEntries(Object.entries(file).sort(([a], [b]) => a.localeCompare(b)));
      writeJson(`${d.siteDir}/history/${r.code}/${year}.json`, sorted);
    }
  }
  writeJson(`${d.siteDir}/status/history.json`, { at: d.now.toISOString(), start, end, ...report });
  d.log?.(`history ${start}~${end}: ${report.regionDays} region-days, stations ${report.stationsTried} tried / ${report.stationsFailed} failed ${report.errors.join(' | ')}`);
  return report;
}
