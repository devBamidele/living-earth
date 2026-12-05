// High-resolution imagery streamed from NASA GIBS while zoomed in.
//
// The base 8K textures (~4.9 km/texel) blur at close zoom. GIBS serves the
// same datasets as 512-px tiles in plain lat/lon (EPSG:4326), down to ~490 m/texel
// (level 7). We keep a "region" render target per layer (4096×3072 texels = 8×6
// tiles) around the view, draw arriving tiles into it, and the Earth shader uses
// it where loaded, falling back to the base texture elsewhere. Two region slots
// (current + previous) per layer mean panning / changing level never blinks.
//
// Verified (Dec 2026): tiles load with CORS *, day = BlueMarble_ShadedRelief_
// Bathymetry (JPEG, cached 3 days by HTTP), night = VIIRS_Black_Marble 2016 (PNG,
// served no-store, so we keep our own Cache API copy). GIBS day tiles match the
// August Blue Marble mosaic best (mean abs diff 3.95/255), so the shader adds
// (current month − August) to keep seasonal snow/vegetation when zoomed in.
//
// Costs nothing until you zoom in; render targets are freed ~45 s after zooming out.
import * as THREE from '../vendor/three.module.js';
import { FOV } from './globe.js';
import { RAD, DEG, clamp, latLonToVec3, vec3ToLatLon, wrap180 } from './geo.js';

const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best';
const URLS = {
  day: (l, r, c) => `${GIBS}/BlueMarble_ShadedRelief_Bathymetry/default/default/500m/${l}/${r}/${c}.jpeg`,
  night: (l, r, c) => `${GIBS}/VIIRS_Black_Marble/default/2016-01-01/500m/${l}/${r}/${c}.png`,
};
export const REFERENCE_MONTH = 8; // GIBS Blue Marble tiles ≈ August mosaic (measured)

const TILE = 512;
const COLS = 8;
const ROWS = 6;
const W = COLS * TILE;
const H = ROWS * TILE;
const MIN_LEVEL = 5; // level 4 ≈ the 8K base; nothing to gain below 5
const MAX_LEVEL = 7; // ~490 m/texel, the data's native resolution
const tileDeg = (l) => 288 / 2 ** l; // GIBS 500m matrix set: 2×1 tiles of 288° at level 0
const levelCols = (l) => Math.round(360 / tileDeg(l));
const levelRows = (l) => Math.round(180 / tileDeg(l));
const SHARP = 1.4; // aim for ≤ 1.4 device px per texel
const MAX_INFLIGHT = 6;
const DRAWS_PER_FRAME = 2;
const FREE_AFTER_MS = 45000;
const CACHE_NAME = 'living-earth-tiles-v1';
const CACHE_MAX_ENTRIES = 1500; // ≈ 100–250 MB on disk, mostly night tiles

// ---- persistent tile cache (Cache API; localhost is a secure context) --------
let cachePromise = null;
let putsSinceTrim = 0;
function tileCache() {
  if (!cachePromise) cachePromise = (self.caches ? caches.open(CACHE_NAME) : Promise.reject()).catch(() => null);
  return cachePromise;
}
async function trimCache(cache) {
  try {
    const keys = await cache.keys(); // insertion order
    for (let i = 0; i < keys.length - CACHE_MAX_ENTRIES; i++) await cache.delete(keys[i]);
  } catch {}
}
async function fetchTile(url, signal) {
  const cache = await tileCache();
  if (cache) {
    const hit = await cache.match(url).catch(() => null);
    if (hit) return hit.blob();
  }
  const r = await fetch(url, { mode: 'cors', credentials: 'omit', signal });
  const type = r.headers.get('content-type') || '';
  if (!r.ok || !type.startsWith('image/')) throw new Error(`tile ${r.status} ${type}`);
  const blob = await r.blob();
  if (cache) {
    cache.put(url, new Response(blob, { headers: { 'content-type': type } })).catch(() => {});
    if (++putsSinceTrim >= 100) {
      putsSinceTrim = 0;
      trimCache(cache);
    }
  }
  return blob;
}

// ---- region slots -------------------------------------------------------------
function makeTarget(renderer) {
  const rt = new THREE.WebGLRenderTarget(W, H, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    colorSpace: THREE.SRGBColorSpace, // SRGB8_ALPHA8: no banding in dark night tiles
    anisotropy: renderer.capabilities.getMaxAnisotropy(),
  });
  rt.texture.wrapS = rt.texture.wrapT = THREE.ClampToEdgeWrapping;
  return rt;
}

class Slot {
  constructor() {
    this.rt = { day: null, night: null };
    this.rect = new THREE.Vector4(0, 0, 1, 1); // lon0 (west), latTop, spanLon, spanLat
    this.level = 0;
    this.c0 = 0;
    this.r0 = 0;
    this.gen = 0;
    this.active = false;
    this.hasNight = false;
    this.loaded = { day: 0, night: 0 };
  }
}

export class DetailImagery {
  constructor(renderer, earthUniforms, { onTile, onNeedReference, onFree } = {}) {
    this.onFree = onFree;
    this.renderer = renderer;
    this.u = earthUniforms;
    this.onTile = onTile || (() => {});
    this.onNeedReference = onNeedReference;
    this.slots = [new Slot(), new Slot()]; // [current, previous]
    this.queue = [];
    this.inflight = new Set();
    this.ready = [];
    this.failures = 0;
    this.backoffUntil = 0;
    this.lastNeeded = 0;
    this.lastEval = 0;
    this.strength = 0;
    this.bytes = 0;
    this.allowed = false; // set once the seasonal reference is ready

    // Tile blit: orthographic camera over the render target, one quad per tile.
    this.blitScene = new THREE.Scene();
    this.blitCam = new THREE.OrthographicCamera(0, W, H, 0, -1, 1);
    this.quadGeo = new THREE.PlaneGeometry(TILE, TILE);
    this._ray = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._sphere = new THREE.Sphere(new THREE.Vector3(), 1);
    this._hit = new THREE.Vector3();
    this._v = new THREE.Vector3();
  }

  get stats() {
    return {
      level: this.slots[0].active ? this.slots[0].level : 0,
      loaded: this.slots[0].loaded.day + this.slots[0].loaded.night,
      queued: this.queue.length + this.inflight.size + this.ready.length,
      detailMB: Math.round(this.bytes / 1048576),
      strength: +this.strength.toFixed(2),
    };
  }

  /** Called every frame; does real work at most every 150 ms. */
  update(now, camera, dist, cssHeight, dpr, baseTexelDeg, sunDir) {
    // Degrees of ground per device pixel at the view centre.
    const degPerPx = (((dist - 1) * 2 * Math.tan((FOV / 2) * RAD)) / (cssHeight * dpr)) * DEG;
    // Fade detail in once the base texture is stretched beyond ~1.2 px/texel.
    const stretch = baseTexelDeg / degPerPx;
    const target = clamp((stretch - 1.2) / 0.8, 0, 1);
    this.strength = target * target * (3 - 2 * target);
    this.u.detailStrength.value = this.allowed && (this.slots[0].active || this.slots[1].active) ? this.strength : 0;
    if (this.strength > 0 && !this.allowed && this.onNeedReference) this.onNeedReference();

    if (now - this.lastEval < 150) return;
    this.lastEval = now;

    if (this.strength <= 0) {
      if (now - this.lastNeeded > FREE_AFTER_MS && (this.slots[0].active || this.slots[1].active)) this.free();
      return;
    }
    this.lastNeeded = now;
    if (now < this.backoffUntil) return;

    // Finest level needed, then coarsen until the visible area fits the region.
    let level = MIN_LEVEL;
    while (level < MAX_LEVEL && tileDeg(level) / TILE > degPerPx * SHARP) level++;
    const view = this._viewBounds(camera);
    if (!view) return;
    let tiles;
    for (; level >= MIN_LEVEL; level--) {
      tiles = this._tileBounds(view, level);
      if (tiles.c1 - tiles.c0 + 1 <= COLS && tiles.r1 - tiles.r0 + 1 <= ROWS) break;
    }
    level = Math.max(level, MIN_LEVEL);
    tiles = this._tileBounds(view, level);

    const cur = this.slots[0];
    const fits =
      cur.active && cur.level === level &&
      tiles.c0 >= cur.c0 && tiles.c1 < cur.c0 + COLS &&
      tiles.r0 >= cur.r0 && tiles.r1 < cur.r0 + ROWS;
    if (!fits) this._newRegion(level, tiles, view);

    // Night tiles only where the sun is low or down somewhere in the region.
    const s = this.slots[0];
    if (!s.hasNight && this._regionNeedsNight(s, sunDir)) this._enableNight(s, view);
    this._pump();
  }

  /** Lat/lon extent of what's on screen (relative to the centre longitude). */
  _viewBounds(camera) {
    let lat0 = 90, lat1 = -90, lon0 = 180, lon1 = -180, centre = null, hits = 0;
    for (let iy = 0; iy <= 6; iy++) {
      for (let ix = 0; ix <= 8; ix++) {
        const x = ix / 4 - 1;
        const y = iy / 3 - 1;
        this._ndc.set(x, y);
        this._ray.setFromCamera(this._ndc, camera);
        if (!this._ray.ray.intersectSphere(this._sphere, this._hit)) continue;
        const g = vec3ToLatLon(this._hit);
        if (!centre) {
          this._ndc.set(0, 0);
          this._ray.setFromCamera(this._ndc, camera);
          centre = this._ray.ray.intersectSphere(this._sphere, this._v) ? vec3ToLatLon(this._v) : g;
        }
        const dl = wrap180(g.lon - centre.lon);
        lon0 = Math.min(lon0, dl);
        lon1 = Math.max(lon1, dl);
        lat0 = Math.min(lat0, g.lat);
        lat1 = Math.max(lat1, g.lat);
        hits++;
      }
    }
    if (!hits) return null;
    return { centre, west: centre.lon + lon0, east: centre.lon + lon1, south: lat0, north: lat1 };
  }

  _tileBounds(v, level) {
    const d = tileDeg(level);
    return {
      c0: Math.floor((v.west + 180) / d), // may be <0 or ≥ levelCols near the dateline; wrapped on fetch
      c1: Math.floor((v.east + 180) / d),
      r0: clamp(Math.floor((90 - v.north) / d), 0, levelRows(level) - 1),
      r1: clamp(Math.floor((90 - v.south) / d), 0, levelRows(level) - 1),
    };
  }

  _newRegion(level, t, view) {
    // Previous current becomes the fallback; recycle the older slot's targets.
    const [prev, old] = this.slots;
    this.slots = [old, prev];
    const s = old;
    s.gen++;
    s.level = level;
    s.c0 = Math.floor((t.c0 + t.c1 + 1) / 2 - COLS / 2);
    s.r0 = clamp(Math.floor((t.r0 + t.r1 + 1) / 2 - ROWS / 2), 0, levelRows(level) - ROWS);
    const d = tileDeg(level);
    s.rect.set(-180 + s.c0 * d, 90 - s.r0 * d, COLS * d, ROWS * d);
    s.loaded.day = s.loaded.night = 0;
    s.hasNight = false;
    if (!s.rt.day) {
      s.rt.day = makeTarget(this.renderer);
      this.bytes += (W * H * 4 * 4) / 3;
    }
    this._clear(s.rt.day);
    if (s.rt.night) this._clear(s.rt.night);
    s.active = true;
    // Keep queued work only for the fallback slot (still useful while we load).
    this.queue = this.queue.filter((j) => j.slot === this.slots[1] && j.gen === this.slots[1].gen);
    this._enqueue(s, 'day', view.centre);
    this._bindUniforms();
  }

  _enableNight(s, view) {
    s.hasNight = true;
    if (!s.rt.night) {
      s.rt.night = makeTarget(this.renderer);
      this.bytes += (W * H * 4 * 4) / 3;
      this._clear(s.rt.night);
    }
    this._enqueue(s, 'night', view.centre);
    this._bindUniforms();
  }

  _regionNeedsNight(s, sunDir) {
    const r = s.rect;
    for (const fy of [0, 0.5, 1]) {
      for (const fx of [0, 0.5, 1]) {
        latLonToVec3(r.y - fy * r.w, r.x + fx * r.z, 1, this._v);
        if (this._v.dot(sunDir) < 0.12) return true; // where city lights start to show (sun < ~7°)
      }
    }
    return false;
  }

  _enqueue(s, layer, centre) {
    const d = tileDeg(s.level);
    const cc = (centre.lon + 180) / d;
    const cr = (90 - centre.lat) / d;
    const jobs = [];
    for (let j = 0; j < ROWS; j++) {
      for (let i = 0; i < COLS; i++) {
        const col = s.c0 + i;
        const row = s.r0 + j;
        // Nearest-to-centre first (unwrapped column distance is fine here).
        const pri = Math.hypot(col + 0.5 - cc, row + 0.5 - cr);
        const wcol = ((col % levelCols(s.level)) + levelCols(s.level)) % levelCols(s.level);
        jobs.push({ slot: s, gen: s.gen, layer, i, j, pri, url: URLS[layer](s.level, row, wcol) });
      }
    }
    jobs.sort((a, b) => a.pri - b.pri);
    // Current region's jobs go ahead of anything still queued for the fallback.
    this.queue = jobs.concat(this.queue);
  }

  _pump() {
    while (this.inflight.size < MAX_INFLIGHT && this.queue.length) {
      const job = this.queue.shift();
      if (job.gen !== job.slot.gen) continue;
      const ctrl = new AbortController();
      const entry = { job, ctrl };
      this.inflight.add(entry);
      fetchTile(job.url, ctrl.signal)
        .then((blob) => createImageBitmap(blob))
        .then((bmp) => {
          if (job.gen === job.slot.gen) {
            this.ready.push({ job, bmp });
            this.failures = 0;
            this.onTile();
          } else bmp.close();
        })
        .catch((e) => {
          if (++this.failures >= 6) {
            // Probably offline: stop trying for a minute; base imagery stays.
            console.warn('[living-earth] detail tiles unavailable, retrying in 60 s', e);
            this.backoffUntil = performance.now() + 60000;
            this.failures = 0;
            this.queue = [];
          }
        })
        .finally(() => {
          this.inflight.delete(entry);
          this._pump();
        });
    }
  }

  /** Draw arrived tiles into their render targets. Returns true if more are waiting. */
  flush() {
    if (!this.ready.length) return false;
    const batch = this.ready.splice(0, DRAWS_PER_FRAME);
    const byTarget = new Map();
    for (const { job, bmp } of batch) {
      const rt = job.slot.rt[job.layer];
      if (job.gen !== job.slot.gen || !rt) {
        bmp.close();
        continue;
      }
      if (!byTarget.has(rt)) byTarget.set(rt, []);
      byTarget.get(rt).push({ job, bmp });
    }
    const r = this.renderer;
    const prevTarget = r.getRenderTarget();
    const prevAutoClear = r.autoClear;
    r.autoClear = false;
    for (const [rt, items] of byTarget) {
      const meshes = items.map(({ job, bmp }) => {
        const tex = new THREE.Texture(bmp);
        tex.flipY = false; // ImageBitmap ignores flipY; flip the quad instead
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.generateMipmaps = false;
        tex.minFilter = THREE.LinearFilter;
        tex.needsUpdate = true;
        const m = new THREE.Mesh(
          this.quadGeo,
          new THREE.MeshBasicMaterial({ map: tex, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })
        );
        m.position.set(job.i * TILE + TILE / 2, H - (job.j * TILE + TILE / 2), 0);
        m.scale.y = -1;
        this.blitScene.add(m);
        job.slot.loaded[job.layer]++;
        return m;
      });
      r.setRenderTarget(rt);
      r.render(this.blitScene, this.blitCam); // one mipmap rebuild per batch
      for (const m of meshes) {
        this.blitScene.remove(m);
        m.material.map.image.close?.();
        m.material.map.dispose();
        m.material.dispose();
      }
    }
    r.setRenderTarget(prevTarget);
    r.autoClear = prevAutoClear;
    return this.ready.length > 0;
  }

  _clear(rt) {
    const r = this.renderer;
    const prev = r.getRenderTarget();
    const c = r.getClearColor(new THREE.Color());
    const a = r.getClearAlpha();
    r.setRenderTarget(rt);
    r.setClearColor(0x000000, 0);
    r.clear(true, false, false);
    r.setClearColor(c, a);
    r.setRenderTarget(prev);
  }

  _bindUniforms() {
    const [a, b] = this.slots;
    const u = this.u;
    u.detailDayA.value = a.rt.day?.texture ?? null;
    u.detailDayB.value = b.rt.day?.texture ?? null;
    u.detailNightA.value = a.rt.night?.texture ?? null;
    u.detailNightB.value = b.rt.night?.texture ?? null;
    u.detailRectA.value.copy(a.rect);
    u.detailRectB.value.copy(b.rect);
    u.detailOn.value.set(a.active ? 1 : 0, b.active ? 1 : 0, a.active && a.rt.night ? 1 : 0, b.active && b.rt.night ? 1 : 0);
  }

  free() {
    for (const s of this.slots) {
      s.gen++;
      s.active = false;
      s.loaded.day = s.loaded.night = 0;
      for (const k of ['day', 'night']) {
        s.rt[k]?.dispose();
        s.rt[k] = null;
      }
    }
    this.queue = [];
    for (const { ctrl } of this.inflight) ctrl.abort();
    for (const { bmp } of this.ready) bmp.close();
    this.ready = [];
    this.bytes = 0;
    this.allowed = false;
    this._bindUniforms();
    this.onFree?.();
  }
}
