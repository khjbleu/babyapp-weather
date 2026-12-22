// 사용: tsx scripts/run.ts forecast | history [일수]
// 환경 변수: KMA_SERVICE_KEY(공공데이터포털 일반 인증키, Decoding), SITE_DIR(기본 site)
// HANDOFF=1(예보만): 기상청에 연결이 안 되면 실패로 끝내지 않고 GITHUB_OUTPUT 에 retry=true 를 남긴다.
import { appendFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { forecastOutcome, runForecast, runHistory } from '../src/jobs';
import { loadRegions } from '../src/regions';

const key = process.env.KMA_SERVICE_KEY?.trim();
if (!key) {
  console.error('KMA_SERVICE_KEY 가 없습니다. 저장소 Settings > Secrets and variables > Actions 에 넣어 주세요.');
  process.exit(2);
}
const siteDir = process.env.SITE_DIR ?? 'site';
mkdirSync(siteDir, { recursive: true });
writeFileSync(`${siteDir}/.nojekyll`, '');
const regions = loadRegions();
const base = { fetchFn: fetch, serviceKey: key, regions, siteDir, now: new Date(), log: console.log };

// 기상청에 연결이 안 돼 일찍 멈췄으면 잠시 쉬고 한 번만 더 해 본다(일시 장애면 대개 회복된다).
const retryWaitMs = Number(process.env.RETRY_WAIT_SEC ?? 90) * 1000;
async function withRetry<R extends { aborted?: boolean }>(run: () => Promise<R>): Promise<R> {
  const r = await run();
  if (!r.aborted) return r;
  console.log(`기상청 연결 실패가 이어져 ${retryWaitMs / 1000}초 뒤 한 번 더 시도합니다.`);
  await new Promise((ok) => setTimeout(ok, retryWaitMs));
  return run();
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'forecast') {
  // 같은 서버에서 다시 해도 또 막혀서(2026-12-22~23 세 번 모두), 여기서 쉬지 않고 새 서버에 넘긴다(forecast.yml).
  const output = process.env.GITHUB_OUTPUT;
  const outcome = forecastOutcome(await runForecast({ ...base, now: new Date() }), process.env.HANDOFF === '1' && !!output);
  if (outcome === 'retry') {
    appendFileSync(output!, 'retry=true\n');
    console.log('::warning::기상청에 연결되지 않아 새 서버에서 한 번 더 받습니다.');
  } else if (outcome === 'fail') process.exit(1);
} else if (cmd === 'history') {
  const days = Math.min(Math.max(Number(arg ?? 7) || 7, 1), 400);
  const r = await withRetry(() => runHistory({ ...base, now: new Date(), days }));
  if (r.stationsTried > 0 && r.stationsFailed === r.stationsTried) process.exit(1);
} else {
  console.error('usage: run.ts forecast | history [days]');
  process.exit(2);
}
