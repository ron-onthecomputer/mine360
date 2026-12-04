/** Flat-earth helpers for a site a few kilometres wide (errors well under a metre at Riverbed). */

export interface Point {
  lat: number;
  lon: number;
}

const M_PER_DEG_LAT = 110_574;
const mPerDegLon = (lat: number) => 111_320 * Math.cos((lat * Math.PI) / 180);

/** Distance in metres. */
export function metres(a: Point, b: Point): number {
  const dy = (b.lat - a.lat) * M_PER_DEG_LAT;
  const dx = (b.lon - a.lon) * mPerDegLon((a.lat + b.lat) / 2);
  return Math.hypot(dx, dy);
}

/** Compass bearing in degrees [0, 360): 0 = north, 90 = east. */
export function bearing(a: Point, b: Point): number {
  const dy = (b.lat - a.lat) * M_PER_DEG_LAT;
  const dx = (b.lon - a.lon) * mPerDegLon((a.lat + b.lat) / 2);
  const deg = (Math.atan2(dx, dy) * 180) / Math.PI;
  return (deg + 360) % 360;
}

export function lerp(a: Point, b: Point, f: number): Point {
  return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f };
}

/** Moves a point by metres east (dx) and north (dy). */
export function offset(p: Point, dxM: number, dyM: number): Point {
  return { lat: p.lat + dyM / M_PER_DEG_LAT, lon: p.lon + dxM / mPerDegLon(p.lat) };
}

export const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
