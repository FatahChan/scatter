export interface LatLng {
  lat: number;
  lng: number;
}

export interface Circle {
  center: LatLng;
  radius: number; // meters
}

const R = 6_371_000;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

/** Great-circle distance in meters. */
export function distance(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Point reached by travelling `meters` from `from` on `bearingDeg`. */
export function destination(from: LatLng, meters: number, bearingDeg: number): LatLng {
  const d = meters / R;
  const brg = toRad(bearingDeg);
  const lat1 = toRad(from.lat);
  const lng1 = toRad(from.lng);
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brg),
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(brg) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2),
    );
  return { lat: toDeg(lat2), lng: ((toDeg(lng2) + 540) % 360) - 180 };
}

export function inside(p: LatLng, c: Circle): boolean {
  return distance(p, c.center) <= c.radius;
}

/**
 * Pick a smaller circle that lies entirely inside `outer`.
 * `rand` returns numbers in [0, 1) so tests can be deterministic.
 */
export function shrinkCircle(outer: Circle, newRadius: number, rand: () => number): Circle {
  const slack = Math.max(0, outer.radius - newRadius);
  // sqrt for uniform distribution over the disc of valid centers
  const dist = slack * Math.sqrt(rand());
  const center = destination(outer.center, dist, rand() * 360);
  return { center, radius: newRadius };
}

/** GeoJSON ring approximating a circle, for drawing on the map. */
export function circleRing(c: Circle, steps = 64): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const p = destination(c.center, c.radius, (i / steps) * 360);
    ring.push([p.lng, p.lat]);
  }
  return ring;
}
