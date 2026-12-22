import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { asosToDay } from '../src/asos';
import { latestBase, morningBase } from '../src/kma';
import { forecastOutcome, runForecast, runHistory } from '../src/jobs';
import { buildRegions, loadRegions, type Station } from '../src/regions';
import { type FetchFn, networkDetail } from '../src/types';
import { NETWORK_BREAK_AFTER } from '../src/jobs';

// 2026-12-02 10:30 KST
const NOW = new Date('2026-12-02T01:30:00Z');

function kmaBody(days: { date: string; tmn: number; tmx: number; sky: number; pty: number }[], code = '00') {
  const item: { category: string; fcstDate: string; fcstTime: string; fcstValue: string }[] = [];
  for (const d of days) {
    const fcstDate = d.date.replaceAll('-', '');
    for (let h = 0; h < 24; h++) {
      const fcstTime = `${String(h).padStart(2, '0')}00`;
      item.push({ category: 'TMP', fcstDate, fcstTime, fcstValue: String(d.tmn + h / 4) });
      item.push({ category: 'SKY', fcstDate, fcstTime, fcstValue: String(d.sky) });
      item.push({ category: 'PTY', fcstDate, fcstTime, fcstValue: String(d.pty) });
    }
    item.push({ category: 'TMN', fcstDate, fcstTime: '0600', fcstValue: d.tmn.toFixed(1) });
    item.push({ category: 'TMX', fcstDate, fcstTime: '1500', fcstValue: d.tmx.toFixed(1) });
  }
  return { response: { header: { resultCode: code, resultMsg: 'NORMAL_SERVICE' }, body: { items: { item } } } };
}

function mock(handler: (url: URL) => unknown): FetchFn & { calls: URL[] } {
  const calls: URL[] = [];
  const fn = (async (input: string) => {
    const url = new URL(input);
    calls.push(url);
    return new Response(JSON.stringify(handler(url)), { status: 200 });
  }) as FetchFn & { calls: URL[] };
  fn.calls = calls;
  return fn;
}

const stations: Station[] = [
  [131, '청주', 36.64, 127.44],
  [133, '대전', 36.37, 127.37],
];
const regions = buildRegions(
  [
    { code: '4311100000', name: '충청북도 청주시 상당구', lat: 36.59, lon: 127.53 },
    { code: '4311200000', name: '충청북도 청주시 서원구', lat: 36.62, lon: 127.46 },
    { code: '3011000000', name: '대전광역시 동구', lat: 36.31, lon: 127.45 },
  ],
  stations,
);

describe('발표 시각', () => {
  it('최신 발표는 발표 15분 뒤부터, 아침 발표는 02시(그 전엔 전날 23시)', () => {
    expect(latestBase(NOW)).toEqual({ baseDate: '20261202', baseTime: '0800' });
    expect(latestBase(new Date('2026-12-01T23:10:00Z'))).toEqual({ baseDate: '20261202', baseTime: '0500' }); // 08:10, 08시 발표는 08:15부터
    expect(latestBase(new Date('2026-12-01T17:10:00Z'))).toEqual({ baseDate: '20261201', baseTime: '2300' }); // 02:10
    expect(morningBase(NOW)).toEqual({ baseDate: '20261202', baseTime: '0200' });
    expect(morningBase(new Date('2026-12-01T17:10:00Z'))).toEqual({ baseDate: '20261201', baseTime: '2300' });
  });
});

describe('예보 작업', () => {
  it('지역별 파일을 앱 형식으로 쓰고, 같은 격자는 한 번만 부르며, 오늘은 하루 한 번만 받는다', async () => {
    const site = mkdtempSync(join(tmpdir(), 'site-'));
    const f = mock((u) =>
      kmaBody([
        { date: '2026-12-02', tmn: -4, tmx: 5, sky: u.searchParams.get('base_time') === '0200' ? 1 : 4, pty: 0 },
        { date: '2026-12-03', tmn: -2, tmx: 7, sky: 3, pty: 3 },
      ]),
    );
    const r = await runForecast({ fetchFn: f, serviceKey: 'k', regions, siteDir: site, now: NOW });
    expect(r.failed).toBe(0);
    const file = JSON.parse(readFileSync(join(site, 'forecast/4311100000.json'), 'utf8'));
    expect(file.region).toBe('4311100000');
    expect(file.today).toMatchObject({ date: '2026-12-02', condition: 'clear', t_min: -4, t_max: 5, t_am: -2, t_pm: 0.5 });
    expect(file.tomorrow).toMatchObject({ date: '2026-12-03', condition: 'snow', t_min: -2, t_max: 7 });
    const grids = new Set(regions.map((x) => `${x.nx},${x.ny}`)).size;
    expect(r.calls).toBe(grids * 2); // 아침(오늘) + 최신(내일)

    // 3시간 뒤 다시: 오늘은 그대로 두고 내일만 새로
    f.calls.length = 0;
    const later = new Date(NOW.getTime() + 3 * 3600_000);
    const r2 = await runForecast({ fetchFn: f, serviceKey: 'k', regions, siteDir: site, now: later });
    expect(r2.calls).toBe(grids);
    expect(f.calls.every((u) => u.searchParams.get('base_time') === '1100')).toBe(true);
    const file2 = JSON.parse(readFileSync(join(site, 'forecast/4311100000.json'), 'utf8'));
    expect(file2.today.condition).toBe('clear');
  });

  it('1시간마다 확인: 새 발표가 없으면 기상청을 부르지 않고, 발표가 나오면 내일만 다시 받는다', async () => {
    const site = mkdtempSync(join(tmpdir(), 'site-'));
    const f = mock(() =>
      kmaBody([
        { date: '2026-12-02', tmn: -4, tmx: 5, sky: 1, pty: 0 },
        { date: '2026-12-03', tmn: -2, tmx: 7, sky: 3, pty: 0 },
      ]),
    );
    const grids = new Set(regions.map((x) => `${x.nx},${x.ny}`)).size;
    await runForecast({ fetchFn: f, serviceKey: 'k', regions, siteDir: site, now: NOW }); // 10:30, 08시 발표
    f.calls.length = 0;
    const r1 = await runForecast({ fetchFn: f, serviceKey: 'k', regions, siteDir: site, now: new Date(NOW.getTime() + 3600_000) }); // 11:30, 11시 발표
    expect(r1.calls).toBe(grids);
    f.calls.length = 0;
    const r2 = await runForecast({ fetchFn: f, serviceKey: 'k', regions, siteDir: site, now: new Date(NOW.getTime() + 2 * 3600_000) }); // 12:30, 새 발표 없음
    expect(r2.calls).toBe(0);
    expect(r2.skipped).toBe(grids);
    // 하루 24번 확인해도 호출은 (발표 8번 + 아침 1번) × 격자
  });

  it('기상청 오류면 그 격자의 이전 파일을 지우지 않고 실패로 센다', async () => {
    const site = mkdtempSync(join(tmpdir(), 'site-'));
    mkdirSync(join(site, 'forecast'), { recursive: true });
    writeFileSync(join(site, 'forecast/4311100000.json'), '{"old":true}');
    const f = mock(() => kmaBody([], '30')); // SERVICE_KEY_IS_NOT_REGISTERED_ERROR
    const r = await runForecast({ fetchFn: f, serviceKey: 'bad', regions, siteDir: site, now: NOW });
    expect(r.ok).toBe(0);
    expect(r.errors[0]).toContain('resultCode 30');
    expect(readFileSync(join(site, 'forecast/4311100000.json'), 'utf8')).toBe('{"old":true}');
  });
});

describe('지난 날씨 작업', () => {
  const asos = (rows: Record<string, unknown>[]) => ({
    response: { header: { resultCode: '00' }, body: { items: { item: rows } } },
  });

  it('관측소 자료를 지역·연도 파일에 합치고, 가까운 관측소에 없는 날은 다음 관측소로', async () => {
    const site = mkdtempSync(join(tmpdir(), 'site-'));
    const f = mock((u) => {
      const stn = u.searchParams.get('stnIds');
      expect(u.searchParams.get('endDt')).toBe('20261201'); // 어제까지
      if (stn === '131') return asos([{ tm: '2026-11-30', minTa: '-3.2', maxTa: '6.1', sumRn: '', avgTca: '2.0', ddMefs: '' }]);
      return asos([
        { tm: '2026-11-30', minTa: '0', maxTa: '9', sumRn: '', avgTca: '9.5' },
        { tm: '2026-12-01', minTa: '-1', maxTa: '3', sumRn: '4.5', avgTca: '10' },
      ]);
    });
    const r = await runHistory({ fetchFn: f, serviceKey: 'k', regions, siteDir: site, now: NOW, days: 3 });
    const sangdang = JSON.parse(readFileSync(join(site, 'history/4311100000/2026.json'), 'utf8'));
    expect(sangdang['2026-11-30']).toMatchObject({ condition: 'clear', t_min: -3.2, t_max: 6.1, source: 'asos' });
    expect(sangdang['2026-12-01']).toMatchObject({ condition: 'rain', t_min: -1 }); // 청주에 없어 대전으로
    expect(r.stationsFailed).toBe(0);
    expect(existsSync(join(site, 'status/history.json'))).toBe(true);
  });

  it('관측 → 날씨: 새 눈 > 비 0.5mm 이상 > 전운량', () => {
    const base = { tm: '2026-01-05', minTa: '-5', maxTa: '1' };
    expect(asosToDay({ ...base, ddMefs: '2.1', sumRn: '3' })?.condition).toBe('snow');
    expect(asosToDay({ ...base, sumRn: '0.5' })?.condition).toBe('rain');
    expect(asosToDay({ ...base, sumRn: '0.1', avgTca: '4' })?.condition).toBe('clear');
    expect(asosToDay({ ...base, avgTca: '7.3' })?.condition).toBe('partly');
    expect(asosToDay({ ...base, avgTca: '9.1' })?.condition).toBe('cloudy');
    expect(asosToDay({ tm: '2026-01-05', minTa: '' })).toBeNull();
  });
});

describe('실제 지역 목록', () => {
  const all = loadRegions();
  it('앱과 같은 시·군·구 전체에 격자와 관측소가 있다', () => {
    expect(all.length).toBe(252);
    for (const r of all) {
      expect(r.nx).toBeGreaterThan(0);
      expect(r.nx).toBeLessThan(150);
      expect(r.ny).toBeGreaterThan(0);
      expect(r.ny).toBeLessThan(254);
      expect(r.stations.length).toBe(3);
    }
  });
  it('알려진 격자·관측소: 서울 종로구 60,127 / 청주는 청주 관측소', () => {
    const jongno = all.find((r) => r.code === '1111000000')!;
    expect([jongno.nx, jongno.ny]).toEqual([60, 127]);
    const cheongju = all.filter((r) => r.name.includes('청주'));
    expect(cheongju.length).toBeGreaterThan(0);
    for (const r of cheongju) expect(r.stations[0]).toBe(131);
  });
  it('한 번 실행에 기상청 호출이 하루 한도(1만)를 넘지 않는다', () => {
    const grids = new Set(all.map((r) => `${r.nx},${r.ny}`)).size;
    // 3시간마다 8회 × 내일 + 하루 한 번 오늘
    expect(grids * 8 + grids).toBeLessThan(10000);
    console.log(`grids=${grids}, calls/day≈${grids * 9}`);
  });
});

describe('연결 실패', () => {
  // undici 가 연결 시간 초과 때 던지는 모양
  const connectTimeout = () => {
    const cause = Object.assign(new Error('Connect Timeout Error (attempted address: apis.data.go.kr:443, timeout: 10000ms)'), {
      code: 'UND_ERR_CONNECT_TIMEOUT',
    });
    return Object.assign(new TypeError('fetch failed'), { cause });
  };
  const bigRegions = buildRegions(
    Array.from({ length: 40 }, (_, i) => ({ code: String(1000 + i), name: `지역${i}`, lat: 33.5 + i * 0.1, lon: 126.5 + i * 0.05 })),
    stations,
  );

  it('오류 원인 코드를 남기고, 주소의 인증키는 남기지 않는다', () => {
    expect(networkDetail(connectTimeout())).toBe(
      'TypeError UND_ERR_CONNECT_TIMEOUT (Connect Timeout Error (attempted address: apis.data.go.kr:443, timeout: 10000ms))',
    );
    const leaky = Object.assign(new TypeError('fetch failed'), { cause: new Error('bad https://x/y?serviceKey=SECRET') });
    expect(networkDetail(leaky)).not.toContain('SECRET');
    expect(networkDetail(new DOMException('timed out', 'TimeoutError'))).toBe('TimeoutError');
  });

  it('예보: 성공 없이 연결 실패가 이어지면 남은 격자를 부르지 않고 멈춘다', async () => {
    const site = mkdtempSync(join(tmpdir(), 'site-'));
    let calls = 0;
    const f = (async () => {
      calls++;
      throw connectTimeout();
    }) as FetchFn;
    const r = await runForecast({ fetchFn: f, serviceKey: 'k', regions: bigRegions, siteDir: site, now: NOW });
    expect(r.aborted).toBe(true);
    expect(r.ok).toBe(0);
    expect(r.failed).toBe(r.grids);
    expect(calls).toBeLessThan(NETWORK_BREAK_AFTER + 4);
    expect(r.errors[0]).toContain('UND_ERR_CONNECT_TIMEOUT');
    expect(forecastOutcome(r, true)).toBe('retry'); // 첫 서버: 새 서버에 넘김
    expect(forecastOutcome(r, false)).toBe('fail'); // 새 서버에서도 안 되면 실패
  });

  it('예보: 한 번이라도 받았으면 띄엄띄엄 실패해도 끝까지 부른다', async () => {
    const site = mkdtempSync(join(tmpdir(), 'site-'));
    let n = 0;
    const ok = mock(() => kmaBody([{ date: '2026-12-02', tmn: 1, tmx: 9, sky: 1, pty: 0 }, { date: '2026-12-03', tmn: 2, tmx: 8, sky: 3, pty: 0 }]));
    const f = (async (u: string) => {
      if (n++ < 2) return ok(u); // 첫 격자(아침·최신 발표 두 번)만 성공
      throw connectTimeout();
    }) as FetchFn;
    const r = await runForecast({ fetchFn: f, serviceKey: 'k', regions: bigRegions, siteDir: site, now: NOW, concurrency: 1 });
    expect(r.aborted).toBeUndefined();
    expect(r.ok + r.failed).toBe(r.grids);
  });

  it('예보: 연결은 됐지만 기상청이 오류를 주면 새 서버에 넘기지 않고 바로 실패', async () => {
    const site = mkdtempSync(join(tmpdir(), 'site-'));
    const f = mock(() => kmaBody([], '30')); // 키 문제
    const r = await runForecast({ fetchFn: f, serviceKey: 'bad', regions: bigRegions, siteDir: site, now: NOW });
    expect(r.aborted).toBeUndefined();
    expect(forecastOutcome(r, true)).toBe('fail');
  });

  it('지난 날씨: 연결 실패가 이어지면 남은 관측소를 부르지 않는다', async () => {
    const site = mkdtempSync(join(tmpdir(), 'site-'));
    const many: Station[] = Array.from({ length: 30 }, (_, i) => [100 + i, `관측소${i}`, 33.5 + i * 0.15, 126.5 + i * 0.08]);
    const rs = buildRegions(
      many.map(([id, , lat, lon]) => ({ code: String(id), name: String(id), lat, lon })),
      many,
    );
    let calls = 0;
    const f = (async () => {
      calls++;
      throw connectTimeout();
    }) as FetchFn;
    const r = await runHistory({ fetchFn: f, serviceKey: 'k', regions: rs, siteDir: site, now: NOW, days: 3 });
    expect(r.aborted).toBe(true);
    expect(r.stationsFailed).toBe(r.stationsTried);
    expect(calls).toBeLessThan(NETWORK_BREAK_AFTER + 3);
  });
});
