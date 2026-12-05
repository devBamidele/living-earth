// Camera controller: drag-to-rotate with inertia, zoom toward cursor (wheel,
// trackpad pinch), double-click fly-to, H/R keys, idle return to home, and the
// ambient drift/rotation. The camera orbits a fixed Earth; state is
// {lat, lon, dist} of the camera (dist from Earth centre, Earth radius = 1).
import * as THREE from '../vendor/three.module.js';
import { FOV } from './globe.js';
import { latLonToVec3, vec3ToLatLon, wrap180, clamp, easeInOutCubic, RAD, DEG } from './geo.js';

const MIN_DIST = 1.32;
const MAX_DIST = 9;
const MAX_LAT = 82;

export class Controls {
  constructor(canvas, camera, cfg, { onInput, onKey } = {}) {
    this.canvas = canvas;
    this.camera = camera;
    this.cfg = cfg;
    this.onInput = onInput || (() => {});
    this.onKey = onKey || (() => {});

    this.home = { lat: cfg.location.lat, lon: cfg.location.lon, dist: this.distForSize(cfg.homeSize) };
    // `base` is where the user (or a flight) put the camera; ambient motion is added on top.
    this.base = { ...this.home };
    this.view = { ...this.home };
    this.targetDist = this.home.dist;

    this.velocity = { lat: 0, lon: 0 }; // deg/s, for inertia
    this.dragging = false;
    this.flight = null;
    this.zoomAnchor = null;
    this.lastInput = -Infinity;
    this.ambientOn = cfg.ambient.motion !== 'none' && !cfg.reducedMotion;
    this.ambientMotion = cfg.ambient.motion === 'none' ? 'rotate' : cfg.ambient.motion;
    this.ambientStart = performance.now();
    this.ambientOffset = { lat: 0, lon: 0 };
    this.atHome = true;

    this._ray = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._sphere = new THREE.Sphere(new THREE.Vector3(), 1);
    this._hit = new THREE.Vector3();
    this._bind();
    this.apply();
  }

  /** Camera distance at which the globe fills `frac` of the viewport height. */
  distForSize(frac) {
    const half = (FOV / 2) * RAD;
    return 1 / Math.sin(Math.atan(frac * Math.tan(half)));
  }

  // ---- input ---------------------------------------------------------------
  _bind() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this._down(e));
    c.addEventListener('pointermove', (e) => this._move(e));
    c.addEventListener('pointerup', (e) => this._up(e));
    c.addEventListener('pointercancel', (e) => this._up(e));
    c.addEventListener('wheel', (e) => this._wheel(e), { passive: false });
    c.addEventListener('dblclick', (e) => this._dbl(e));
    // Safari trackpad pinch (gesture events). Plash may intercept pinch for its
    // own page magnification; scroll-wheel zoom works regardless.
    c.addEventListener('gesturestart', (e) => {
      e.preventDefault();
      this._pinchStart = this.targetDist;
      this._setAnchor(e.clientX, e.clientY);
    });
    c.addEventListener('gesturechange', (e) => {
      e.preventDefault();
      this._input();
      this.targetDist = clamp(this._pinchStart / e.scale, MIN_DIST, MAX_DIST);
    });
    c.addEventListener('gestureend', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => this._key(e));
  }

  _input() {
    this.lastInput = performance.now();
    this.atHome = false;
    this.onInput();
  }

  _down(e) {
    if (e.button !== 0) return;
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {}
    this.dragging = true;
    this.flight = null;
    this.zoomAnchor = null;
    this._freezeAmbient();
    this.velocity.lat = this.velocity.lon = 0;
    this._last = { x: e.clientX, y: e.clientY, t: e.timeStamp };
    this.canvas.classList.add('dragging');
    this._input();
  }

  _move(e) {
    if (!this.dragging) return;
    const dt = Math.max(1, e.timeStamp - this._last.t) / 1000;
    const dx = e.clientX - this._last.x;
    const dy = e.clientY - this._last.y;
    this._last = { x: e.clientX, y: e.clientY, t: e.timeStamp };
    // Degrees per CSS pixel so the surface under the cursor roughly follows it.
    const k = this._degPerPx();
    const dLon = -dx * k / Math.max(0.35, Math.cos(this.base.lat * RAD));
    const dLat = dy * k;
    this.base.lon = wrap180(this.base.lon + dLon);
    this.base.lat = clamp(this.base.lat + dLat, -MAX_LAT, MAX_LAT);
    // Smoothed release velocity.
    const a = 0.35;
    this.velocity.lon = this.velocity.lon * (1 - a) + (dLon / dt) * a;
    this.velocity.lat = this.velocity.lat * (1 - a) + (dLat / dt) * a;
    this._input();
  }

  _up(e) {
    if (!this.dragging) return;
    this.dragging = false;
    this.canvas.classList.remove('dragging');
    // Drop velocity if the pointer paused before release.
    if (e.timeStamp - this._last.t > 80) this.velocity.lat = this.velocity.lon = 0;
    this._input();
  }

  _wheel(e) {
    e.preventDefault();
    this.flight = null;
    this._freezeAmbient();
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= window.innerHeight;
    // ctrlKey = pinch in browsers that map pinch to wheel.
    const speed = e.ctrlKey ? 0.01 : 0.0022;
    const range = this.targetDist - 1;
    this.targetDist = clamp(1 + range * Math.exp(dy * speed), MIN_DIST, MAX_DIST);
    this._setAnchor(e.clientX, e.clientY);
    this._input();
  }

  _dbl(e) {
    const hit = this.pickGeo(e.clientX, e.clientY);
    if (!hit) return;
    this._freezeAmbient();
    this.flyTo(hit.lat, hit.lon, clamp(this.view.dist - (this.view.dist - 1) * 0.5, MIN_DIST, MAX_DIST));
    this._input();
  }

  _key(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'h') {
      this.goHome();
      this._input();
      this.onKey('home');
    } else if (k === 'r') {
      this.ambientOn = !this.ambientOn;
      this._freezeAmbient();
      this._ambientPaused = !this.ambientOn; // start from wherever the camera is now
      this.onKey(this.ambientOn ? 'rotate-on' : 'rotate-off');
      this._input();
    }
  }

  _setAnchor(x, y) {
    const geo = this.pickGeo(x, y);
    this.zoomAnchor = geo ? { x, y, lat: geo.lat, lon: geo.lon } : null;
  }

  _degPerPx() {
    const h = this.canvas.clientHeight || window.innerHeight;
    return ((this.view.dist - 1) * 2 * Math.tan((FOV / 2) * RAD) / h) * DEG;
  }

  /** Lat/lon on the globe under a CSS-pixel position, or null if off-globe. */
  pickGeo(x, y) {
    const r = this.canvas.getBoundingClientRect();
    this._ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    this._ray.setFromCamera(this._ndc, this.camera);
    const p = this._ray.ray.intersectSphere(this._sphere, this._hit);
    return p ? vec3ToLatLon(p) : null;
  }

  // ---- motion ------------------------------------------------------------
  /** Fold the current ambient offset into base so stopping it causes no jump. */
  _freezeAmbient() {
    this.base.lat = clamp(this.base.lat + this.ambientOffset.lat, -MAX_LAT, MAX_LAT);
    this.base.lon = wrap180(this.base.lon + this.ambientOffset.lon);
    this.ambientOffset.lat = this.ambientOffset.lon = 0;
    this.ambientStart = performance.now();
    this._ambientPaused = true;
  }

  flyTo(lat, lon, dist, { duration } = {}) {
    const from = { lat: this.base.lat + this.ambientOffset.lat, lon: this.base.lon + this.ambientOffset.lon, dist: this.view.dist };
    this.ambientOffset.lat = this.ambientOffset.lon = 0;
    const dLon = wrap180(lon - from.lon);
    const arc = Math.acos(clamp(latLonToVec3(from.lat, from.lon).dot(latLonToVec3(lat, lon)), -1, 1)) * DEG;
    const ms = duration ?? (this.cfg.reducedMotion ? 0 : clamp(900 + arc * 14 + Math.abs(dist - from.dist) * 120, 900, 2600));
    this.flight = { from, to: { lat, lon: from.lon + dLon, dist }, t0: performance.now(), ms, lift: Math.min(1.2, arc / 90) * (from.dist + dist) * 0.25 };
    this.velocity.lat = this.velocity.lon = 0;
    this.zoomAnchor = null;
    this.targetDist = dist;
  }

  goHome() {
    this.flyTo(this.home.lat, this.home.lon, this.home.dist);
    this._returningHome = true;
  }

  /** Advance one frame. Returns true while something is moving at full rate. */
  update(now, dt) {
    let active = this.dragging;

    if (this.flight) {
      const f = this.flight;
      const t = f.ms <= 0 ? 1 : clamp((now - f.t0) / f.ms, 0, 1);
      const e = easeInOutCubic(t);
      this.base.lat = f.from.lat + (f.to.lat - f.from.lat) * e;
      this.base.lon = wrap180(f.from.lon + (f.to.lon - f.from.lon) * e);
      // Gentle zoom-out arc on long flights.
      this.view.dist = f.from.dist + (f.to.dist - f.from.dist) * e + Math.sin(Math.PI * t) * f.lift;
      this.targetDist = this.view.dist;
      if (t >= 1) {
        this.flight = null;
        this.targetDist = f.to.dist;
        if (this._returningHome) {
          this._returningHome = false;
          this.atHome = true;
          this.ambientStart = now;
          this._ambientPaused = false;
        }
      }
      active = true;
    } else if (!this.dragging) {
      // Inertia (exponential decay, ~0.25 s time constant).
      const sp = Math.hypot(this.velocity.lat, this.velocity.lon);
      if (sp > 0.05) {
        this.base.lon = wrap180(this.base.lon + this.velocity.lon * dt);
        this.base.lat = clamp(this.base.lat + this.velocity.lat * dt, -MAX_LAT, MAX_LAT);
        const decay = Math.exp(-dt / 0.25);
        this.velocity.lat *= decay;
        this.velocity.lon *= decay;
        active = true;
      } else this.velocity.lat = this.velocity.lon = 0;

      // Smooth zoom toward targetDist, keeping the anchor point under the cursor.
      const dd = this.targetDist - this.view.dist;
      if (Math.abs(dd) > 1e-4) {
        this.view.dist += dd * (1 - Math.exp(-dt / 0.09));
        this.apply();
        if (this.zoomAnchor) {
          const g = this.pickGeo(this.zoomAnchor.x, this.zoomAnchor.y);
          if (g) {
            this.base.lat = clamp(this.base.lat + (this.zoomAnchor.lat - g.lat), -MAX_LAT, MAX_LAT);
            this.base.lon = wrap180(this.base.lon + wrap180(this.zoomAnchor.lon - g.lon));
          }
        }
        active = true;
      } else {
        this.view.dist = this.targetDist;
        this.zoomAnchor = null;
      }

      // Idle → ease home, then resume ambient motion.
      if (!this.atHome && !this.flight && !active && now - this.lastInput > this.cfg.idleTimeout * 1000) {
        this.goHome();
        active = true;
      }
    }

    // Ambient motion: paused by any interaction, resumed after the idle return home (or by R).
    if (this.ambientOn && !this.flight && !this.dragging && !this._ambientPaused) {
      const tMin = (now - this.ambientStart) / 60000;
      const a = this.cfg.ambient;
      if (this.ambientMotion === 'rotate') {
        // Camera moves west → Earth appears to turn eastward, as it really does.
        this.ambientOffset.lon = -a.rotationSpeed * tMin;
        this.ambientOffset.lat = 0;
      } else {
        const ph = (2 * Math.PI * tMin) / a.driftPeriod;
        this.ambientOffset.lon = a.driftAmplitude * Math.sin(ph);
        this.ambientOffset.lat = a.driftAmplitude * 0.18 * Math.sin(ph * 0.5);
      }
    }

    this.view.lat = clamp(this.base.lat + this.ambientOffset.lat, -MAX_LAT, MAX_LAT);
    this.view.lon = wrap180(this.base.lon + this.ambientOffset.lon);
    this.apply();
    return active;
  }

  apply() {
    latLonToVec3(this.view.lat, this.view.lon, this.view.dist, this.camera.position);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
  }
}
