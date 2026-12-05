// Living Earth — entry point. Wires config, globe, layers, controls, label and
// the render-on-demand loop.
import { loadConfig } from './config.js';
import { Globe } from './globe.js';
import { Clouds } from './clouds.js';
import { Pins } from './pins.js';
import { Controls } from './interaction.js';
import { Label, Tooltip } from './label.js';
import { DebugStats } from './debug.js';
import { subsolarPoint } from './sun.js';
import { DetailImagery, REFERENCE_MONTH } from './detail.js';

const $ = (s) => document.querySelector(s);

async function start() {
  const cfg = loadConfig();
  const canvas = $('#globe');
  const globe = new Globe(canvas, cfg);

  const dark = matchMedia('(prefers-color-scheme: dark)');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const applyScheme = () => globe.setLook(dark.matches ? 'dark' : 'light');
  applyScheme();

  const monthNow = () => new Date(cfg.timeOverride ?? Date.now()).getUTCMonth() + 1;
  const { clouds: cloudTex } = await globe.load(cfg.clouds.enabled, monthNow());
  const clouds = cloudTex ? new Clouds(globe.scene, cloudTex, globe.sunDir, cfg) : null;
  const pins = cfg.pins.length ? new Pins(globe.scene, cfg.pins) : null;
  let refRequested = false;
  const detail = cfg.detail.enabled
    ? new DetailImagery(globe.renderer, globe.earthUniforms, {
        onTile: () => wake(),
        onNeedReference: () => {
          if (refRequested) return;
          refRequested = true;
          globe.ensureSeasonalReference(REFERENCE_MONTH).then((ok) => {
            detail.allowed = ok;
            refRequested = ok; // retry later if it failed
            wake();
          });
        },
        onFree: () => {
          globe.releaseSeasonal();
          refRequested = false;
        },
      })
    : null;
  const tooltip = new Tooltip($('#tip'));
  const label = new Label($('#label'), cfg);
  const debug = new DebugStats($('#debug'), globe, cfg.debug);
  debug.detail = detail;

  // ---- render scheduling ---------------------------------------------------
  // Full rate (rAF) while interacting / flying / easing; otherwise a timer at
  // idleFps. With reduced motion and nothing animating, one frame per minute.
  let raf = 0;
  let timer = 0;
  let last = performance.now();
  let paused = document.hidden;
  let activeUntil = 0; // keep full rate briefly after input so motion starts instantly
  let revealed = false;

  const controls = new Controls(canvas, globe.camera, cfg, {
    onInput: () => {
      activeUntil = performance.now() + 250;
      wake();
    },
  });

  function updateSun() {
    const s = subsolarPoint(new Date(cfg.timeOverride ?? Date.now()));
    globe.setSun(s.lat, s.lon);
  }
  updateSun();
  setInterval(() => {
    updateSun();
    globe.setMonth(monthNow()).then((changed) => {
      if (!changed) return;
      if (detail?.allowed) globe.ensureSeasonalReference(REFERENCE_MONTH);
      wake();
    });
    wake();
  }, 60000);

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, cfg.maxPixelRatio);
    globe.resize(window.innerWidth, window.innerHeight, dpr);
    pins?.setDpr(dpr);
    wake();
  }
  window.addEventListener('resize', resize);
  resize();

  function frame(now) {
    raf = 0;
    timer = 0;
    if (paused) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const t0 = performance.now();

    const moving = controls.update(now, dt);
    const ms = Date.now();
    // Up close, the 2048-px cloud map and the sun glint both look smeared:
    // fade them with zoom (like descending below the cloud deck).
    const zf = Math.min(1, Math.max(0, (controls.view.dist - 1.55) / (2.6 - 1.55)));
    const zoomFade = zf * zf * (3 - 2 * zf);
    globe.setZoomFactor(zoomFade);
    if (clouds) {
      globe.setCloudOffset(clouds.update(ms));
      clouds.uniforms.opacity.value = zoomFade;
      clouds.mesh.visible = zoomFade > 0.001;
      globe.setCloudVisibility(zoomFade);
    }
    pins?.setSun(globe.sunDir);
    let detailBusy = false;
    if (detail) {
      detail.update(now, globe.camera, controls.view.dist, window.innerHeight, globe.renderer.getPixelRatio(), globe.baseTexelDeg, globe.sunDir);
      detailBusy = detail.flush();
    }
    const animate = !cfg.reducedMotion;
    pins?.update(now / 1000, animate);
    if (tooltip.current && pins) {
      // Keep the tooltip attached to its pin while the globe moves.
      const hit = pins.project(tooltip.current, globe.camera, window.innerWidth, window.innerHeight);
      if (hit) tooltip.show(hit);
      else {
        tooltip.hide();
        pinnedTip = false;
      }
    }
    globe.render();
    if (!revealed) {
      revealed = true;
      requestAnimationFrame(() => document.documentElement.classList.add('ready'));
    }

    const full = moving || detailBusy || now < activeUntil;
    debug.frame(performance.now() - t0, full ? 'active' : 'idle');
    window.__livingEarthFrames = (window.__livingEarthFrames || 0) + 1;

    if (full) schedule(0);
    else {
      const ambient = animate && (controls.ambientOn || pins);
      schedule(ambient ? 1000 / cfg.idleFps : 60000);
    }
  }

  // Exactly one pending frame at any time (a timer for idle, or a rAF).
  function schedule(delay) {
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    raf = timer = 0;
    if (delay <= 0) raf = requestAnimationFrame(frame);
    else timer = setTimeout(() => ((timer = 0), (raf = requestAnimationFrame(frame))), delay);
  }

  function wake() {
    if (paused || raf) return;
    if (!timer) last = performance.now(); // resuming from a long pause: don't jump dt
    schedule(0);
  }

  // ---- pins: hover (Browsing Mode) and click --------------------------------
  const lastPointer = { x: -1, y: -1 };
  let pinnedTip = false;
  let downAt = null;
  canvas.addEventListener('pointermove', (e) => {
    lastPointer.x = e.clientX;
    lastPointer.y = e.clientY;
    if (!pins || controls.dragging) return;
    const hit = pins.pick(e.clientX, e.clientY, globe.camera, window.innerWidth, window.innerHeight);
    canvas.classList.toggle('over-pin', !!hit);
    if (hit) tooltip.show(hit);
    else if (!pinnedTip) tooltip.hide();
  });
  canvas.addEventListener('pointerdown', (e) => (downAt = { x: e.clientX, y: e.clientY }));
  canvas.addEventListener('click', (e) => {
    if (!pins || !downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4) return;
    const hit = pins.pick(e.clientX, e.clientY, globe.camera, window.innerWidth, window.innerHeight);
    pinnedTip = !!hit;
    if (hit) tooltip.show(hit);
    else tooltip.hide();
  });
  canvas.addEventListener('pointerleave', () => {
    if (!pinnedTip) tooltip.hide();
  });

  // ---- environment -----------------------------------------------------------
  document.addEventListener('visibilitychange', () => {
    paused = document.hidden;
    console.info('[living-earth] visibility', document.visibilityState);
    window.__livingEarthVisibility = (window.__livingEarthVisibility || []).concat([[Date.now(), document.visibilityState]]);
    if (!paused) {
      updateSun();
      label.refresh();
      wake();
    } else {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      raf = timer = 0;
    }
  });
  dark.addEventListener('change', () => {
    applyScheme();
    wake();
  });
  motion.addEventListener('change', () => {
    cfg.reducedMotion = motion.matches;
    if (cfg.reducedMotion) controls.ambientOn = false;
    wake();
  });
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    console.warn('[living-earth] WebGL context lost; reloading in 3 s');
    setTimeout(() => location.reload(), 3000);
  });
  window.addEventListener('pagehide', () => {
    detail?.free();
    globe.dispose();
  });

  // Scripted access for testing/measurement (harmless in normal use).
  window.__livingEarth = {
    flyTo: (lat, lon, dist) => (controls.flyTo(lat, lon, dist ?? controls.view.dist), activeUntil = performance.now() + 250, wake()),
    home: () => (controls.goHome(), wake()),
    capture: () => (globe.render(), canvas.toDataURL('image/png')),
    controls,
    detail,
  };

  // First frame → fade in from black (see `revealed` in frame()).
  wake();
}

start().catch((e) => {
  // Never show errors on screen; stay black and retry later.
  console.error('[living-earth] failed to start; retrying in 60 s', e);
  setTimeout(() => location.reload(), 60000);
});
