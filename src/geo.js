import { Vector3 } from '../vendor/three.module.js';

export const RAD = Math.PI / 180;
export const DEG = 180 / Math.PI;

// Matches three.js SphereGeometry UVs with an equirectangular texture:
// lon 0 → +X, lon +90°E → −Z, north pole → +Y.
export function latLonToVec3(lat, lon, r = 1, out = new Vector3()) {
  const la = lat * RAD;
  const lo = lon * RAD;
  return out.set(r * Math.cos(la) * Math.cos(lo), r * Math.sin(la), -r * Math.cos(la) * Math.sin(lo));
}

export function vec3ToLatLon(v) {
  const r = v.length();
  return { lat: Math.asin(v.y / r) * DEG, lon: Math.atan2(-v.z, v.x) * DEG };
}

export const wrap180 = (x) => ((((x + 180) % 360) + 360) % 360) - 180;
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
