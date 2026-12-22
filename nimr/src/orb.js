import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const CYAN = new THREE.Color('#3FD6FF');
const BLUE = new THREE.Color('#1A6BFF');
const BACKGROUND = new THREE.Color('#05070D');

// من الأعلى للأخف: ننزل درجة كلما نقص عدد الإطارات
const QUALITY = [
  { particles: 15000, dpr: 1.5 },
  { particles: 10000, dpr: 1.25 },
  { particles: 6500, dpr: 1 },
  { particles: 4000, dpr: 0.75 },
];
const MIN_FPS = 50;

const NOISE = /* glsl */ `
  vec3 hash3(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx) * 2.0 - 1.0;
  }
  // ضجيج ناعم بثلاث قنوات
  vec3 noise3(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash3(i), hash3(i + vec3(1,0,0)), f.x), mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x), mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y),
      f.z);
  }`;

const additive = (options) =>
  new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, ...options });

function randomDirection() {
  return new THREE.Vector3().randomDirection();
}

function createParticles(uniforms) {
  const count = QUALITY[0].particles;
  const position = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    // أغلبها قرب السطح، والباقي يملأ الداخل
    const radius = Math.random() < 0.68 ? 0.93 + Math.random() * 0.1 : Math.cbrt(Math.random()) * 0.95;
    randomDirection().multiplyScalar(radius).toArray(position, i * 3);
    seed[i] = Math.random();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('seed', new THREE.BufferAttribute(seed, 1));

  const material = additive({
    uniforms,
    vertexShader: /* glsl */ `
      attribute float seed;
      uniform float uTime, uFlow, uLevel, uPixel;
      varying float vGlow, vRadius;
      ${NOISE}
      void main() {
        float r = length(position);
        vec3 dir = position / r;
        vec3 n = noise3(dir * 2.6 + vec3(0.0, uFlow * 0.35, uFlow * 0.2));
        float ridge = pow(1.0 - abs(n.x), 5.0);              // عروق بلازما على السطح
        float breathe = sin(uTime * 1.1) * 0.022;
        float wave = sin(r * 9.0 - uFlow * 5.0) * 0.05 * uLevel;
        float push = breathe + n.y * 0.05 + wave + uLevel * (0.07 + 0.3 * max(n.z, 0.0) * seed);
        vec3 p = dir * r * (1.0 + push) + n * 0.03;
        vec4 view = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * view;
        float depth = smoothstep(-5.4, -3.2, view.z);        // الخلفي أخفت
        float twinkle = 0.65 + 0.35 * sin(uTime * (1.0 + seed * 3.0) + seed * 40.0);
        vGlow = (0.16 + 0.9 * ridge) * twinkle * (0.3 + 0.7 * depth) * (1.0 + uLevel * 1.1);
        vRadius = r;
        gl_PointSize = uPixel * (0.011 + 0.014 * seed * seed + 0.006 * uLevel) / -view.z;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uCyan, uBlue;
      varying float vGlow, vRadius;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = pow(max(1.0 - d, 0.0), 1.6);
        vec3 color = mix(uBlue, uCyan, clamp(vGlow * 1.3 + (1.0 - vRadius) * 0.3, 0.0, 1.0));
        gl_FragColor = vec4(color * a * vGlow, 1.0);
      }`,
  });
  return new THREE.Points(geometry, material);
}

// شرائط مواجهة للكاميرا من النواة إلى السطح، بعضها يتفرّع من منتصف البرق
function createFilaments(uniforms) {
  const MAIN = 16;
  const BRANCHES = 16;
  const STEPS = 36;
  const data = { position: [], aDir: [], aEnd: [], aInfo: [] };
  const index = [];
  const mains = Array.from({ length: MAIN }, () => ({ dir: randomDirection(), seed: Math.random() * 50 }));

  for (let f = 0; f < MAIN + BRANCHES; f++) {
    const isBranch = f >= MAIN;
    const { dir, seed } = mains[f % MAIN];
    const end = isBranch ? dir.clone().addScaledVector(randomDirection(), 0.7).normalize() : dir;
    const start = isBranch ? 0.35 + Math.random() * 0.3 : 0;
    for (let s = 0; s <= STEPS; s++) {
      for (const side of [-1, 1]) {
        data.position.push(s / STEPS, side, 0);
        data.aDir.push(...dir);
        data.aEnd.push(...end);
        data.aInfo.push(seed, start);
      }
      if (s < STEPS) {
        const v = (f * (STEPS + 1) + s) * 2;
        index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(index);
  for (const [name, values] of Object.entries(data)) {
    geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, name === 'aInfo' ? 2 : 3));
  }

  const material = additive({
    uniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec3 aDir, aEnd;
      attribute vec2 aInfo;
      uniform float uTime, uFlow, uLevel;
      varying float vAlong, vSide, vPower;
      ${NOISE}
      vec3 jag(vec3 dir, float seed, float t) {
        vec3 q = vec3(t * 5.0, seed, uFlow * 1.6);
        return noise3(q) * 0.13 + noise3(q * vec3(3.4, 1.0, 1.7) + 9.0) * 0.055;
      }
      vec3 trunk(float t) {
        vec3 dir = normalize(aDir + noise3(vec3(aInfo.x, uFlow * 0.16, 3.0)) * 0.55);
        return dir * t * (1.0 + uLevel * 0.12) + jag(dir, aInfo.x, t) * sin(3.1416 * min(t, 0.92));
      }
      vec3 path(float t) {
        if (aInfo.y == 0.0) return trunk(t);
        vec3 from = trunk(aInfo.y);
        return mix(from, aEnd * (1.0 + uLevel * 0.12), t) + jag(aEnd, aInfo.x + 21.0, t) * sin(3.1416 * t);
      }
      void main() {
        float t = position.x;
        vec4 a = modelViewMatrix * vec4(path(t), 1.0);
        vec4 b = modelViewMatrix * vec4(path(t + 0.02), 1.0);
        vec2 tangent = normalize(b.xy - a.xy + 1e-5);
        float thin = aInfo.y == 0.0 ? 1.0 : 0.6;
        float width = mix(0.022, 0.007, t) * thin * (1.0 + uLevel * 0.8);
        a.xy += vec2(-tangent.y, tangent.x) * position.y * width;
        gl_Position = projectionMatrix * a;
        float flicker = noise3(vec3(aInfo.x * 3.0, uFlow * 2.4, 1.0)).x * 0.5 + 0.5;
        vPower = (0.12 + pow(flicker, 2.2) * 1.5) * (0.55 + uLevel * 1.15) * thin;
        vAlong = t;
        vSide = position.y;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uCyan, uBlue;
      varying float vAlong, vSide, vPower;
      void main() {
        float edge = pow(max(1.0 - abs(vSide), 0.0), 1.5); // max: حواف التنعيم قد تتجاوز 1 فتظهر نقاط بيضاء
        float fade = 1.0 - smoothstep(0.75, 1.0, vAlong) * 0.8;
        vec3 color = mix(uCyan, uBlue, vAlong * 0.45) + vec3(0.35) * edge * (1.0 - vAlong);
        gl_FragColor = vec4(color * edge * fade * vPower, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

function createCore(uniforms) {
  const material = additive({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = position.xy;
        vec4 center = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        gl_Position = projectionMatrix * (center + vec4(position.xy * 1.35, 0.0, 0.0));
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uCyan, uBlue;
      uniform float uTime, uFlow, uLevel;
      varying vec2 vUv;
      ${NOISE}
      void main() {
        float d = length(vUv) * 1.35;
        float swirl = noise3(vec3(vUv * 5.0, uFlow * 0.7)).x;
        float hot = exp(-d * d * (90.0 - uLevel * 30.0)) * (0.7 + uLevel * 0.45);
        float glow = exp(-d * 4.6) * (0.34 + uLevel * 0.3) * (1.0 + swirl * 0.35);
        float rim = exp(-pow((d - 1.0) * 7.0, 2.0)) * (0.045 + uLevel * 0.07);
        float cut = smoothstep(1.35, 1.0, d);
        vec3 color = mix(uCyan, vec3(1.0), 0.55) * hot + mix(uBlue, uCyan, 0.35) * glow + uBlue * rim;
        gl_FragColor = vec4(color * cut, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  return mesh;
}

function createRing(uniforms, radius, ticks, major) {
  const points = [];
  const add = (angle, r) => points.push(Math.cos(angle) * r, Math.sin(angle) * r, 0);
  const SEGMENTS = 240;
  for (let i = 0; i < SEGMENTS; i++) {
    add((i / SEGMENTS) * Math.PI * 2, radius);
    add(((i + 1) / SEGMENTS) * Math.PI * 2, radius);
  }
  for (let i = 0; i < ticks; i++) {
    const angle = (i / ticks) * Math.PI * 2;
    add(angle, radius);
    add(angle, radius + (i % major === 0 ? 0.075 : 0.032));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const material = additive({
    uniforms,
    vertexShader: /* glsl */ `
      varying float vDepth;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        vDepth = smoothstep(-5.7, -3.0, view.z);
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uCyan, uBlue;
      uniform float uLevel;
      varying float vDepth;
      void main() {
        gl_FragColor = vec4(mix(uBlue, uCyan, vDepth) * (0.12 + 0.55 * vDepth) * (1.0 + uLevel * 0.5), 1.0);
      }`,
  });
  return new THREE.LineSegments(geometry, material);
}

export class Orb {
  /**
   * @param canvas لوحة الرسم
   * @param stage العنصر الذي تتوسّطه الكرة
   */
  constructor(canvas, stage) {
    this.stage = stage;
    this.level = 0;
    this.spin = 0.12;
    this.quality = 0;
    this.frames = 0;
    this.elapsed = 0;
    this.warmup = 3; // ثوانٍ لا نقيس فيها السرعة، لأن بطء التحميل مؤقت
    this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.35 : 1;

    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
    this.scene = new THREE.Scene();
    this.scene.background = BACKGROUND;
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 50);
    this.camera.position.z = 4.3;

    this.uniforms = {
      uTime: { value: 0 },
      uFlow: { value: 0 },
      uLevel: { value: 0 },
      uPixel: { value: 1 },
      uCyan: { value: CYAN },
      uBlue: { value: BLUE },
    };
    this.particles = createParticles(this.uniforms);
    this.filaments = createFilaments(this.uniforms);
    this.body = new THREE.Group();
    this.body.add(this.particles, this.filaments);
    this.ringA = createRing(this.uniforms, 1.24, 120, 10);
    this.ringB = createRing(this.uniforms, 1.38, 72, 6);
    this.scene.add(createCore(this.uniforms), this.body, this.ringA, this.ringB);

    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 2 });
    this.composer = new EffectComposer(this.renderer, target);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.6, 0.35, 0.12);
    // نخفّف أوسع طبقات التوهج حتى تبقى الخلفية داكنة
    this.bloom.compositeMaterial.uniforms.bloomFactors.value = [1, 0.85, 0.55, 0.16, 0.05];
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    // للتجربة فقط: ?quality=0..3 يثبّت الجودة ويوقف التخفيض التلقائي
    const locked = new URLSearchParams(location.search).get('quality');
    this.locked = locked !== null && Boolean(QUALITY[locked]);
    this.setQuality(this.locked ? Number(locked) : 0);

    new ResizeObserver(() => this.resize()).observe(stage);
    addEventListener('resize', () => this.resize());
  }

  setQuality(index) {
    this.quality = index;
    this.particles.geometry.setDrawRange(0, QUALITY[index].particles);
    this.resize();
  }

  resize() {
    const width = innerWidth;
    const height = innerHeight;
    const dpr = Math.min(devicePixelRatio, QUALITY[this.quality].dpr);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);

    // نزيح الكاميرا لتكون الكرة في منتصف المساحة الفارغة بجانب المحادثة
    const box = this.stage.getBoundingClientRect();
    const centerX = box.left + box.width / 2;
    const centerY = box.top + box.height * 0.45;
    const fit = Math.min(box.height, box.width) / height; // يصغّر الكرة إذا ضاقت المساحة
    this.camera.zoom = Math.min(fit * 0.98, 1);
    this.camera.aspect = width / height;
    this.camera.setViewOffset(width, height, width / 2 - centerX, height / 2 - centerY, width, height);
    this.uniforms.uPixel.value = height * dpr * this.camera.zoom * 1.45;
  }

  /** @param target مستوى الصوت 0..1، و thinking يسرّع الدوران */
  update(dt, target, thinking) {
    this.watchFps(dt);
    const step = Math.min(dt, 0.05);
    const speed = target > this.level ? 18 : 6; // صعود سريع وهبوط ناعم
    this.level += (target * this.calm - this.level) * (1 - Math.exp(-speed * step));
    this.spin += ((thinking ? 0.7 : 0.12) - this.spin) * (1 - Math.exp(-3 * step));

    const u = this.uniforms;
    u.uTime.value += step;
    u.uFlow.value += step * this.calm * (0.5 + (thinking ? 0.7 : 0) + this.level * 1.6);
    u.uLevel.value = this.level;
    this.bloom.strength = 0.55 + this.level * 0.2;

    const t = u.uTime.value;
    this.body.rotation.y += step * this.spin;
    this.body.rotation.x = Math.sin(t * 0.13) * 0.15;
    this.ringA.rotation.set(1.22 + Math.sin(t * 0.17) * 0.12, 0.32, t * 0.1, 'YXZ');
    this.ringB.rotation.set(1.36, -0.5 + Math.sin(t * 0.12) * 0.12, -t * 0.07, 'ZYX');
    this.composer.render(step);
  }

  watchFps(dt) {
    if (this.locked || dt > 0.5) return; // تبويب كان مخفيًا
    if (this.warmup > 0) {
      this.warmup -= dt;
      return;
    }
    this.frames++;
    this.elapsed += dt;
    if (this.elapsed < 2) return;
    const fps = this.frames / this.elapsed;
    this.frames = this.elapsed = 0;
    if (fps < MIN_FPS && this.quality < QUALITY.length - 1) this.setQuality(this.quality + 1);
  }
}
