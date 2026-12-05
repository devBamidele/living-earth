// Small glowing pins with a soft pulse, plus screen-space picking for hover/click.
import * as THREE from '../vendor/three.module.js';
import { latLonToVec3 } from './geo.js';

const vert = /* glsl */ `
  attribute float phase;
  uniform float dpr;
  uniform float px;
  uniform vec3 sunDir;
  varying float vFacing;
  varying float vPhase;
  varying float vDay;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vFacing = dot(normalize(wp.xyz), normalize(cameraPosition - wp.xyz));
    vPhase = phase;
    vDay = smoothstep(-0.05, 0.25, dot(normalize(wp.xyz), sunDir));
    gl_PointSize = px * dpr;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

const frag = /* glsl */ `
  uniform float time;
  uniform float pulse;
  uniform float hovered;   // index of hovered pin, -1 if none
  varying float vFacing;
  varying float vPhase;
  varying float vDay;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    float core = smoothstep(0.13, 0.07, r);
    float glow = exp(-r * r * 30.0) * 0.55;
    float t = fract(time / 3.2 + vPhase);
    float ring = smoothstep(0.045, 0.0, abs(r - (0.12 + t * 0.8))) * (1.0 - t) * (1.0 - t) * 0.55 * pulse;
    vec3 col = vec3(1.0, 0.86, 0.62);
    // Soft dark halo under the core keeps the pin legible on bright daylit land.
    // Only needed in daylight; on the night side it would read as a dark ring.
    float halo = smoothstep(0.3, 0.1, r) * 0.45 * vDay;
    float vis = smoothstep(0.02, 0.2, vFacing);
    float light = core + glow + ring;
    // Premultiplied output (blending: ONE, ONE_MINUS_SRC_ALPHA).
    gl_FragColor = vec4(col * light * vis, clamp(halo + core + glow * 0.4 + ring * 0.5, 0.0, 1.0) * vis);
    #include <colorspace_fragment>
  }`;

export class Pins {
  constructor(scene, pins) {
    this.pins = pins;
    this.world = pins.map((p) => latLonToVec3(p.lat, p.lon, 1.0035));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.world.flatMap((v) => [v.x, v.y, v.z])), 3));
    g.setAttribute('phase', new THREE.BufferAttribute(new Float32Array(pins.map((_, i) => (i * 0.37) % 1)), 1));
    this.uniforms = { time: { value: 0 }, pulse: { value: 1 }, dpr: { value: 1 }, px: { value: 44 }, hovered: { value: -1 }, sunDir: { value: new THREE.Vector3(1, 0, 0) } };
    this.points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: vert,
        fragmentShader: frag,
        transparent: true,
        depthTest: false, // occlusion handled by vFacing (back side fades out)
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      })
    );
    this.points.renderOrder = 3;
    scene.add(this.points);
    this._v = new THREE.Vector3();
    this._c = new THREE.Vector3();
  }

  setDpr(dpr) {
    this.uniforms.dpr.value = dpr;
  }

  setSun(v) {
    this.uniforms.sunDir.value.copy(v);
  }

  update(seconds, pulse) {
    this.uniforms.time.value = seconds;
    this.uniforms.pulse.value = pulse ? 1 : 0;
  }

  /** Screen position of a pin, or null when it's on the far side. */
  project(pin, camera, w, h) {
    const i = this.pins.indexOf(pin);
    if (i < 0) return null;
    this._c.copy(camera.position).normalize();
    if (this._v.copy(this.world[i]).normalize().dot(this._c) < 0.15) return null;
    const s = this._v.copy(this.world[i]).project(camera);
    return { pin, x: (s.x * 0.5 + 0.5) * w, y: (-s.y * 0.5 + 0.5) * h };
  }

  /** Nearest visible pin within `radius` CSS px of (x, y), or null. */
  pick(x, y, camera, w, h, radius = 14) {
    let best = null;
    let bestD = radius;
    for (const pin of this.pins) {
      const s = this.project(pin, camera, w, h);
      const d = s ? Math.hypot(s.x - x, s.y - y) : Infinity;
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }
}
