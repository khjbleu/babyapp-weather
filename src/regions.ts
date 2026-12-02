// 시·군·구(앱과 같은 목록) → 기상청 격자, 가까운 ASOS 관측소 순서.
import { readFileSync } from 'node:fs';
import { latLonToGrid } from './grid';

export interface RegionInfo {
  code: string;
  name: string;
  lat: number;
  lon: number;
  nx: number;
  ny: number;
  /** 가까운 관측소 id 순서(첫 관측소 자료가 없으면 다음 것). */
  stations: number[];
}

export type Station = [id: number, name: string, lat: number, lon: number];

/** 두 점 사이 거리(km, 구면 근사). */
export function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6371;
  const d = Math.PI / 180;
  const x = (bLon - aLon) * d * Math.cos(((aLat + bLat) / 2) * d);
  const y = (bLat - aLat) * d;
  return Math.sqrt(x * x + y * y) * R;
}

export function buildRegions(sigungu: { code: string; name: string; lat: number; lon: number }[], stations: Station[]): RegionInfo[] {
  return sigungu.map((r) => ({
    ...r,
    ...latLonToGrid(r.lat, r.lon),
    stations: [...stations]
      .sort((a, b) => distanceKm(r.lat, r.lon, a[2], a[3]) - distanceKm(r.lat, r.lon, b[2], b[3]))
      .slice(0, 3)
      .map((s) => s[0]),
  }));
}

export function loadRegions(dataDir = 'data'): RegionInfo[] {
  const sigungu = JSON.parse(readFileSync(`${dataDir}/sigungu.json`, 'utf8'));
  const stations = JSON.parse(readFileSync(`${dataDir}/stations.json`, 'utf8')) as Station[];
  return buildRegions(sigungu, stations);
}
