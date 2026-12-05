// Cloud layer: a slightly larger sphere using NASA's Blue Marble cloud map as
// alpha. Lit by the sun, fading to near-invisible on the night side so city
// lights show through. Drift is derived from the clock, so it's stateless.
import * as THREE from '../vendor/three.module.js';

const vert = /* glsl */ `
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

const frag = /* glsl */ `
  uniform sampler2D cloudMap;
  uniform vec3 sunDir;
  uniform float offset;
  uniform float opacity;
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vPos;
  void main() {
    vec3 n = normalize(vN);
    vec3 v = normalize(cameraPosition - vPos);
    float c = texture2D(cloudMap, vec2(vUv.x + offset, vUv.y)).r;
    float a = smoothstep(0.12, 0.88, c);
    float ndl = dot(n, sunDir);
    float lit = smoothstep(-0.14, 0.22, ndl);
    float shade = clamp(ndl * 0.75 + 0.3, 0.0, 1.0);
    vec3 col = vec3(0.97, 0.98, 1.0) * mix(0.55, 1.0, shade);
    // Sunset tint near the terminator.
    float tw = smoothstep(-0.14, 0.0, ndl) * (1.0 - smoothstep(0.0, 0.18, ndl));
    col = mix(col, vec3(1.0, 0.72, 0.5), tw * 0.5);
    // Slightly thinner straight on, denser toward the limb (longer path).
    float limb = mix(0.85, 1.0, pow(1.0 - max(dot(n, v), 0.0), 2.0));
    float alpha = a * mix(0.06, 0.9, lit) * limb * opacity;
    gl_FragColor = vec4(col * lit, alpha);
    #include <colorspace_fragment>
  }`;

export class Clouds {
  constructor(scene, texture, sunDir, cfg) {
    this.cfg = cfg;
    this.uniforms = {
      cloudMap: { value: texture },
      sunDir: { value: sunDir },
      offset: { value: 0 },
      opacity: { value: 1 },
    };
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(1.007, 192, 96),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: vert,
        fragmentShader: frag,
        transparent: true,
        depthWrite: false,
      })
    );
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);
  }

  /** UV offset for the current time (also used for the surface shadow). */
  offsetAt(ms) {
    const deg = (ms / 3.6e6) * this.cfg.clouds.driftDegreesPerHour;
    return ((deg / 360) % 1 + 1) % 1;
  }

  update(ms) {
    const o = this.offsetAt(ms);
    this.uniforms.offset.value = o;
    return o;
  }
}
