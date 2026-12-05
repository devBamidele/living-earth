// ?debug=1 overlay: fps, frame time, draw calls, texture memory, render mode.
// Stats are also exposed on window.__livingEarthStats for scripted measurement.

export class DebugStats {
  constructor(el, globe, enabled) {
    this.el = el;
    this.globe = globe;
    this.enabled = enabled;
    this.frames = 0;
    this.cpu = 0;
    this.t0 = performance.now();
    this.stats = {};
    window.__livingEarthStats = this.stats;
    if (enabled) el.hidden = false;
  }

  frame(cpuMs, mode) {
    this.frames++;
    this.cpu += cpuMs;
    this.mode = mode;
    const now = performance.now();
    if (now - this.t0 < 1000) return;
    const r = this.globe.renderer;
    const s = this.stats;
    s.fps = +((this.frames * 1000) / (now - this.t0)).toFixed(1);
    s.frameMs = +(this.cpu / this.frames).toFixed(2);
    s.drawCalls = r.info.render.calls;
    s.triangles = r.info.render.triangles;
    s.textures = r.info.memory.textures;
    s.textureMB = Math.round(this.globe.textureBytes / 1048576);
    s.resolution = this.globe.resolution;
    s.mode = mode;
    s.canvas = `${r.domElement.width}×${r.domElement.height}`;
    s.dpr = r.getPixelRatio();
    if (this.detail) Object.assign(s, { detail: this.detail.stats });
    s.jsHeapMB = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null;
    this.frames = 0;
    this.cpu = 0;
    this.t0 = now;
    if (this.enabled) {
      this.el.textContent =
        `${s.fps} fps · ${s.frameMs} ms cpu · ${s.mode}\n` +
        `${s.drawCalls} draws · ${s.triangles.toLocaleString()} tris\n` +
        `${s.textures} tex · ~${s.textureMB} MB (${s.resolution})\n` +
        `${s.canvas} @${s.dpr}x` +
        (s.detail ? `\ndetail L${s.detail.level} · ${s.detail.loaded} tiles · ${s.detail.queued} queued · ${s.detail.detailMB} MB` : '');
    }
  }
}
