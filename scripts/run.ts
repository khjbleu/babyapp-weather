// 사용: tsx scripts/run.ts forecast | history [일수]
// 환경 변수: KMA_SERVICE_KEY(공공데이터포털 일반 인증키, Decoding), SITE_DIR(기본 site)
import { writeFileSync, mkdirSync } from 'node:fs';
import { runForecast, runHistory } from '../src/jobs';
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

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'forecast') {
  const r = await runForecast(base);
  // 절반 넘게 실패하면 Actions 를 빨갛게(키·서비스 문제 알림). 받은 만큼은 이미 썼다.
  if (r.ok + r.skipped === 0 || r.failed > r.grids / 2) process.exit(1);
} else if (cmd === 'history') {
  const days = Math.min(Math.max(Number(arg ?? 7) || 7, 1), 400);
  const r = await runHistory({ ...base, days });
  if (r.stationsTried > 0 && r.stationsFailed === r.stationsTried) process.exit(1);
} else {
  console.error('usage: run.ts forecast | history [days]');
  process.exit(2);
}
