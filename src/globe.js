// Renderer, camera, Earth surface (day/night shader), atmosphere rim and starfield.
import * as THREE from '../vendor/three.module.js';
import { latLonToVec3 } from './geo.js';

export const FOV = 30;

const earthVert = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vPos;
  void main() {
    vUv = uv;
    vN = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

const earthFrag = /* glsl */ `
  uniform sampler2D dayMap;
  uniform sampler2D nightMap;
  uniform sampler2D waterMap;
  uniform sampler2D cloudMap;
  uniform vec3 sunDir;
  uniform float cloudOffset;
  uniform float cloudShadow;   // 0..1 strength (0 = off: performance mode, no clouds, zoomed in)
  uniform float hasWater;
  uniform float glint;         // 1 at home zoom, lower up close (glint would fill the screen)
  // High-res detail regions streamed while zoomed in (see detail.js).
  uniform sampler2D detailDayA;
  uniform sampler2D detailDayB;
  uniform sampler2D detailNightA;
  uniform sampler2D detailNightB;
  uniform vec4 detailRectA;    // lon0 (west), latTop, spanLon, spanLat (degrees)
  uniform vec4 detailRectB;
  uniform vec4 detailOn;       // dayA, dayB, nightA, nightB present
  uniform float detailStrength;
  uniform sampler2D seasonMap; // (this month − August), precomputed; tiles are an August mosaic
  uniform float seasonal;      // 1 = apply seasonMap
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vPos;

  // Position inside a detail region: xy = texture uv, z = weight (soft edges).
  vec3 regionUV(vec4 r) {
    float lon = vUv.x * 360.0 - 180.0;
    float lat = vUv.y * 180.0 - 90.0;
    float x = fract((lon - r.x) / 360.0) * 360.0 / r.z;
    float y = (r.y - lat) / r.w;
    float w = smoothstep(0.0, 0.012, x) * (1.0 - smoothstep(0.988, 1.0, x))
            * smoothstep(0.0, 0.012, y) * (1.0 - smoothstep(0.988, 1.0, y));
    return vec3(x, 1.0 - y, w);
  }

  // Un-premultiply (unloaded texels are transparent black) and weight.
  vec4 detailSample(sampler2D t, vec3 r, float on) {
    vec4 c = texture2D(t, r.xy);
    return vec4(c.rgb / max(c.a, 1e-3), smoothstep(0.5, 1.0, c.a) * r.z * on);
  }

  // Prefer the current region (A), then the previous one (B).
  vec4 detailBlend(vec4 a, vec4 b) {
    return vec4(mix(b.rgb, a.rgb, a.a), a.a + (1.0 - a.a) * b.a);
  }

  void main() {
    vec3 n = normalize(vN);
    vec3 v = normalize(cameraPosition - vPos);
    float ndl = dot(n, sunDir);

    // Day weight across the terminator. The sun's disc and atmospheric
    // refraction make the real twilight zone ~6-18° wide, so blend over
    // roughly -7°..+6° of sun elevation (sin ≈ -0.12..0.10).
    float dayF = smoothstep(-0.12, 0.10, ndl);

    vec3 day = texture2D(dayMap, vUv).rgb;
    vec3 nightTex = texture2D(nightMap, vUv).rgb;
    if (detailStrength > 0.0) {
      vec3 ra = regionUV(detailRectA);
      vec3 rb = regionUV(detailRectB);
      vec4 d = detailBlend(detailSample(detailDayA, ra, detailOn.x), detailSample(detailDayB, rb, detailOn.y));
      if (seasonal > 0.5) {
        // Small differences (vegetation, dry season): shift the tile colours.
        // Large ones (snow, sea ice): use this month's own map so snow stays
        // crisp rather than a white veil over summer detail.
        vec3 delta = texture2D(seasonMap, vUv).rgb * 2.0 - 1.0;
        float change = smoothstep(0.08, 0.2, max(abs(delta.r), max(abs(delta.g), abs(delta.b))));
        d.rgb = mix(d.rgb + delta, day, change);
      }
      day = mix(day, clamp(d.rgb, 0.0, 1.0), d.a * detailStrength);
      vec4 nd = detailBlend(detailSample(detailNightA, ra, detailOn.z), detailSample(detailNightB, rb, detailOn.w));
      nightTex = mix(nightTex, nd.rgb, nd.a * detailStrength);
    }
    float water = hasWater > 0.5 ? texture2D(waterMap, vUv).r : 0.0;

    float cloud = 0.0;
    if (cloudShadow > 0.001) {
      // Soft shadows: the same cloud map, darkening the surface beneath.
      vec2 cuv = vec2(vUv.x + cloudOffset, vUv.y);
      cloud = smoothstep(0.15, 0.9, texture2D(cloudMap, cuv).r) * cloudShadow;
    }

    // Lambert with a small wrap so low sun angles fade rather than cut off.
    float diff = clamp(ndl * 0.92 + 0.08, 0.0, 1.0);
    vec3 dayCol = day * (0.015 + 1.12 * diff);
    dayCol *= 1.0 - cloud * 0.28;

    // Sun glint on water only.
    vec3 h = normalize(sunDir + v);
    // Tight core + faint wide sheen reads as a glint rather than a smudge.
    float nh = max(dot(n, h), 0.0);
    float spec = (pow(nh, 400.0) * 0.55 + pow(nh, 40.0) * 0.045) * water * smoothstep(0.0, 0.25, ndl);
    dayCol += vec3(1.0, 0.95, 0.86) * spec * glint * (1.0 - cloud);

    // Warm light just at the terminator (narrow, so land doesn't turn muddy).
    float twilight = smoothstep(-0.10, 0.0, ndl) * (1.0 - smoothstep(0.0, 0.1, ndl));
    dayCol = mix(dayCol, dayCol * vec3(1.2, 0.85, 0.66) + vec3(0.035, 0.012, 0.004), twilight * 0.35);

    // City lights: lift above the Black Marble base so land/ocean stay dark.
    vec3 night = nightTex;
    float lum = dot(night, vec3(0.2126, 0.7152, 0.0722));
    vec3 lights = night * smoothstep(0.02, 0.25, lum) * 1.8;
    vec3 nightBase = night * 0.18;
    vec3 nightCol = (nightBase + lights) * (1.0 - cloud * 0.65);

    vec3 col = mix(nightCol, dayCol, dayF);

    // Thin blue haze toward the limb on the sunlit side.
    float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    col += vec3(0.28, 0.52, 1.0) * fres * smoothstep(-0.15, 0.5, ndl) * 0.5;

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

// Back-face shell: glow peaks right at the Earth's silhouette and fades outward.
// For a ray tangent to the unit sphere, exiting a shell of radius R,
// dot(normal, rayDir) = sqrt(1 - 1/R²) — independent of camera distance.
const ATMOS_R = 1.035;
const atmosVert = /* glsl */ `
  varying vec3 vNView;
  varying vec3 vPosView;
  varying vec3 vNWorld;
  void main() {
    vNView = normalize(normalMatrix * normal);
    vNWorld = normalize(mat3(modelMatrix) * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vPosView = mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;
const atmosFrag = /* glsl */ `
  uniform vec3 sunDir;
  uniform float strength;
  varying vec3 vNView;
  varying vec3 vPosView;
  varying vec3 vNWorld;
  void main() {
    float d = dot(normalize(vNView), normalize(vPosView));
    float edge = ${Math.sqrt(1 - 1 / (ATMOS_R * ATMOS_R)).toFixed(4)};
    float glow = pow(smoothstep(0.0, edge, d), 2.4);
    float ndl = dot(normalize(vNWorld), sunDir);
    float lit = smoothstep(-0.25, 0.3, ndl);
    // Orange only where the sun is actually below the horizon at that point.
    vec3 col = mix(vec3(0.9, 0.58, 0.42), vec3(0.32, 0.58, 1.0), smoothstep(-0.22, -0.02, ndl));
    gl_FragColor = vec4(col * glow * lit * strength, 1.0);
    #include <colorspace_fragment>
  }`;

const starVert = /* glsl */ `
  attribute float size;
  attribute vec3 tint;
  uniform float dpr;
  varying vec3 vTint;
  void main() {
    vTint = tint;
    gl_PointSize = size * dpr;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const starFrag = /* glsl */ `
  uniform float brightness;
  varying vec3 vTint;
  void main() {
    float r = length(gl_PointCoord * 2.0 - 1.0);
    float a = smoothstep(1.0, 0.0, r);
    gl_FragColor = vec4(vTint * a * a * brightness, 1.0);
    #include <colorspace_fragment>
  }`;

export class Globe {
  constructor(canvas, cfg) {
    this.cfg = cfg;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: cfg.antialias,
      alpha: false, // opaque canvas: cheaper to composite, no premultiplied-alpha edge artifacts
      powerPreference: cfg.performanceMode ? 'low-power' : 'default',
      preserveDrawingBuffer: false,
    });
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.info.autoReset = true;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 200);
    this.sunDir = new THREE.Vector3(1, 0, 0);
    this.textureBytes = 0;

    this.earthUniforms = {
      dayMap: { value: null },
      nightMap: { value: null },
      waterMap: { value: null },
      cloudMap: { value: null },
      sunDir: { value: this.sunDir },
      cloudOffset: { value: 0 },
      cloudShadow: { value: 0 },
      hasWater: { value: 0 },
      glint: { value: 1 },
      detailDayA: { value: null },
      detailDayB: { value: null },
      detailNightA: { value: null },
      detailNightB: { value: null },
      detailRectA: { value: new THREE.Vector4(0, 0, 1, 1) },
      detailRectB: { value: new THREE.Vector4(0, 0, 1, 1) },
      detailOn: { value: new THREE.Vector4(0, 0, 0, 0) },
      detailStrength: { value: 0 },
      seasonMap: { value: null },
      seasonal: { value: 0 },
    };
    const segs = cfg.performanceMode ? 96 : 160;
    this.earth = new THREE.Mesh(
      new THREE.SphereGeometry(1, segs * 2, segs),
      new THREE.ShaderMaterial({ uniforms: this.earthUniforms, vertexShader: earthVert, fragmentShader: earthFrag })
    );
    this.earth.renderOrder = 1;
    this.scene.add(this.earth);

    this.atmosUniforms = { sunDir: { value: this.sunDir }, strength: { value: 0.85 } };
    this.atmos = new THREE.Mesh(
      new THREE.SphereGeometry(ATMOS_R, 128, 64),
      new THREE.ShaderMaterial({
        uniforms: this.atmosUniforms,
        vertexShader: atmosVert,
        fragmentShader: atmosFrag,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
      })
    );
    this.atmos.renderOrder = 4;
    this.scene.add(this.atmos);

    this.stars = this._makeStars(cfg.performanceMode ? 1200 : 2600);
    this.stars.renderOrder = 0;
    this.scene.add(this.stars);
  }

  _makeStars(count) {
    // Deterministic PRNG so the sky doesn't reshuffle on reload.
    let s = 1234567;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const pos = new Float32Array(count * 3);
    const size = new Float32Array(count);
    const tint = new Float32Array(count * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      v.set(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
      if (v.lengthSq() < 1e-4) v.set(1, 0, 0);
      v.normalize().multiplyScalar(90);
      pos.set([v.x, v.y, v.z], i * 3);
      const m = rnd() ** 6; // most stars faint, a few bright
      size[i] = 0.9 + m * 2.2;
      const b = 0.25 + m * 0.75;
      const warm = rnd();
      tint.set([b * (0.85 + 0.15 * warm), b * 0.9, b * (1.0 - 0.15 * warm)], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('size', new THREE.BufferAttribute(size, 1));
    g.setAttribute('tint', new THREE.BufferAttribute(tint, 3));
    this.starUniforms = { dpr: { value: 1 }, brightness: { value: 0.7 } };
    return new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.starUniforms,
        vertexShader: starVert,
        fragmentShader: starFrag,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
      })
    );
  }

  _loadTexture(url, { srgb = false, single = false, repeat = false } = {}) {
    return new THREE.TextureLoader().loadAsync(url).then((t) => {
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (single) t.format = THREE.RedFormat; // 1 byte/texel for masks
      if (repeat) t.wrapS = THREE.RepeatWrapping;
      t.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.userData.bytes = (t.image.width * t.image.height * (single ? 1 : 4) * 4) / 3;
      return t;
    });
  }

  /** Upload to the GPU now, then drop the decoded image (~130 MB per 8K layer)
   *  from page memory. three only re-reads it if needsUpdate is set again; on
   *  WebGL context loss we reload the page instead. */
  _upload(t) {
    this.renderer.initTexture(t);
    const img = t.image;
    t.source.data = { width: img.width, height: img.height };
    if (img instanceof HTMLImageElement) img.src = '';
    this.textureBytes += t.userData.bytes;
  }

  _dayUrl(month) {
    return `assets/day_${String(month).padStart(2, '0')}_${this.resolution}.jpg`;
  }

  /** Load textures; resolves when the required ones are on the GPU.
   *  month: 1–12, picks the matching Blue Marble monthly mosaic (seasonal snow/vegetation). */
  async load(withClouds, month) {
    const maxTex = this.renderer.capabilities.maxTextureSize;
    this.resolution = !this.cfg.performanceMode && maxTex >= 8192 ? '8k' : '4k';
    const optional = (p, what) =>
      p.catch((e) => {
        console.warn(`[living-earth] ${what} unavailable, continuing without it`, e);
        return null;
      });

    const [day, night, water, clouds] = await Promise.all([
      this._loadTexture(this._dayUrl(month), { srgb: true }),
      this._loadTexture(`assets/night_${this.resolution}.jpg`, { srgb: true }),
      optional(this._loadTexture('assets/water_4k.png', { single: true }), 'water mask'),
      withClouds ? optional(this._loadTexture('assets/clouds_2k.jpg', { single: true, repeat: true }), 'clouds') : null,
    ]);
    const u = this.earthUniforms;
    u.dayMap.value = day;
    u.nightMap.value = night;
    u.waterMap.value = water;
    u.hasWater.value = water ? 1 : 0;
    u.cloudMap.value = clouds;
    this.cloudShadowBase = clouds && !this.cfg.performanceMode ? 1 : 0;
    u.cloudShadow.value = this.cloudShadowBase;
    for (const t of [day, night, water, clouds]) if (t) this._upload(t);
    this.month = month;
    return { clouds };
  }

  /** Swap the day texture when the month changes. Keeps the old one on failure. */
  async setMonth(month) {
    if (month === this.month || this._loadingMonth === month) return false;
    this._loadingMonth = month;
    try {
      const t = await this._loadTexture(this._dayUrl(month), { srgb: true });
      this._upload(t);
      const old = this.earthUniforms.dayMap.value;
      this.earthUniforms.dayMap.value = t;
      if (old) {
        this.textureBytes -= old.userData.bytes || 0;
        old.dispose();
      }
      this.month = month;
      return true;
    } catch (e) {
      console.warn('[living-earth] monthly texture unavailable, keeping current', e);
      return false;
    } finally {
      this._loadingMonth = null;
    }
  }

  /** Base texel size in degrees (for deciding when detail tiles are needed). */
  get baseTexelDeg() {
    return 360 / (this.resolution === '8k' ? 8192 : 4096);
  }

  /** Load the precomputed (this month − August) map used to keep seasons when
   *  detail tiles (an August mosaic) are shown. Not needed in August. */
  async ensureSeasonalReference(referenceMonth) {
    const u = this.earthUniforms;
    const month = this.month;
    if (month === referenceMonth) {
      u.seasonal.value = 0;
      return true;
    }
    if (u.seasonMap.value && this._seasonFor === month) {
      u.seasonal.value = 1;
      return true;
    }
    try {
      const t = await this._loadTexture(`assets/season_${String(month).padStart(2, '0')}_4k.png`);
      if (this.month !== month) {
        t.dispose();
        return this.ensureSeasonalReference(referenceMonth);
      }
      this._upload(t);
      const old = u.seasonMap.value;
      u.seasonMap.value = t;
      if (old) {
        this.textureBytes -= old.userData.bytes || 0;
        old.dispose();
      }
      this._seasonFor = month;
      u.seasonal.value = 1;
      return true;
    } catch (e) {
      console.warn('[living-earth] seasonal map unavailable', e);
      u.seasonal.value = 0;
      return false;
    }
  }

  releaseSeasonal() {
    const u = this.earthUniforms;
    if (u.seasonMap.value) {
      this.textureBytes -= u.seasonMap.value.userData.bytes || 0;
      u.seasonMap.value.dispose();
      u.seasonMap.value = null;
    }
    u.seasonal.value = 0;
    this._seasonFor = null;
  }

  /** 0 = clouds (and their shadows) hidden, 1 = full. */
  setCloudVisibility(v) {
    this.earthUniforms.cloudShadow.value = this.cloudShadowBase * v;
  }

  /** Zoom-dependent detail: 0 = fully zoomed in, 1 = home and beyond. */
  setZoomFactor(z) {
    this.earthUniforms.glint.value = 0.15 + 0.85 * z;
  }

  setSun(lat, lon) {
    latLonToVec3(lat, lon, 1, this.sunDir);
  }

  setCloudOffset(u) {
    this.earthUniforms.cloudOffset.value = u;
  }

  setLook(scheme) {
    // Light appearance: slightly lifted sky (CSS background) with dimmer stars.
    this.starUniforms.brightness.value = scheme === 'light' ? 0.35 : 0.7;
    this.renderer.setClearColor(scheme === 'light' ? 0x0b1424 : 0x000000, 1);
  }

  resize(w, h, dpr) {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.starUniforms.dpr.value = dpr;
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.scene.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
    for (const k of ['dayMap', 'nightMap', 'waterMap', 'cloudMap']) this.earthUniforms[k].value?.dispose();
    this.renderer.dispose();
  }
}
