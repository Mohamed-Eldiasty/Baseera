/* Trackstations 3D story: small helpers shared by the models and the scenes. */
import * as THREE from './three-module.js';
export { THREE };

export const C = {
  night: 0x050c0a, deep: 0x0b1714, pine: 0x0c2620, green: 0x12483a, jade: 0x3fb58a, mint: 0x7cf0c4,
  gold: 0xd4af6a, amber: 0xffcf7d, cream: 0xf3eee3, sand: 0xc2a878, red: 0xff5a3c
};
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const span = (t, a, b) => clamp((t - a) / (b - a));
export const ease = t => t * t * (3 - 2 * t);
export const sspan = (t, a, b) => ease(span(t, a, b));
export const outCubic = t => 1 - Math.pow(1 - t, 3);
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* Joins many small shapes into one mesh per material, so a whole truck is a handful of draw calls. */
export class Build {
  constructor() { this.parts = {}; }
  add(mat, geo, p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1]) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), new THREE.Vector3(...s)));
    (this.parts[mat] = this.parts[mat] || []).push(g);
    return this;
  }
  both(mat, geo, p, r = [0, 0, 0], s) { this.add(mat, geo, p, r, s); return this.add(mat, geo, [p[0], p[1], -p[2]], [-r[0], -r[1], r[2]], s); }
  geometries() {
    const out = {};
    for (const k in this.parts) {
      const list = this.parts[k]; let n = 0; list.forEach(g => { n += g.attributes.position.count; });
      const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2); let o = 0;
      list.forEach(g => { pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2); o += g.attributes.position.count; });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      out[k] = g;
    }
    return out;
  }
  group(mats) {
    const g = new THREE.Group(), geos = this.geometries();
    for (const k in geos) { const m = new THREE.Mesh(geos[k], mats[k]); m.name = k; g.add(m); }
    return g;
  }
}
export const box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
export const cyl = (r, h, n = 20, r2 = r, open = false, a0 = 0, a1 = Math.PI * 2) => new THREE.CylinderGeometry(r, r2, h, n, 1, open, a0, a1);
/* A box with rounded edges: an extruded rounded rectangle with a bevel. */
export function rbox(x, y, z, r = .06, n = 3) {
  const s = new THREE.Shape(), a = x / 2 - r, b = y / 2 - r;
  s.moveTo(-a, -b - r); s.lineTo(a, -b - r); s.absarc(a, -b, r, -Math.PI / 2, 0); s.lineTo(a + r, b); s.absarc(a, b, r, 0, Math.PI / 2); s.lineTo(-a, b + r); s.absarc(-a, b, r, Math.PI / 2, Math.PI); s.lineTo(-a - r, -b); s.absarc(-a, -b, r, Math.PI, Math.PI * 1.5);
  const g = new THREE.ExtrudeGeometry(s, { depth: z - r * 1.2, bevelEnabled: true, bevelThickness: r * .6, bevelSize: r * .6, bevelOffset: -r * .6, bevelSegments: n, curveSegments: 4 });
  g.translate(0, 0, -(z - r * 1.2) / 2); return g;
}
export function poly(pts, depth, bevel = .03, holes = []) {
  const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1]))); holes.forEach(h => s.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(p[0], p[1])))));
  const g = new THREE.ExtrudeGeometry(s, { depth: depth - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 10 });
  g.translate(0, 0, -(depth - bevel * 2) / 2); return g;
}
/* A cylinder between two points (struts, pipes, hydraulic rods). */
export function rod(a, b, r, n = 10) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), g = new THREE.CylinderGeometry(r, r, d.length(), n);
  g.applyMatrix4(new THREE.Matrix4().compose(A.add(B).multiplyScalar(.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()), new THREE.Vector3(1, 1, 1)));
  return g;
}

/* Lines with a real width in pixels, that can be drawn bit by bit and carry pulses along them. */
const LINE_V = `
attribute vec3 prev, next; attribute float side, along; uniform vec2 uRes; uniform float uWidth; varying float vA; varying float vS;
void main(){
  vA=along; vS=side;
  vec4 c=projectionMatrix*modelViewMatrix*vec4(position,1.), p=projectionMatrix*modelViewMatrix*vec4(prev,1.), n=projectionMatrix*modelViewMatrix*vec4(next,1.);
  vec2 a=p.xy/max(p.w,.001), b=n.xy/max(n.w,.001), d=(b-a)*uRes; d=length(d)>.0001?normalize(d):vec2(1.,0.);
  c.xy+=vec2(-d.y,d.x)*side*(uWidth*1.5+1.)/uRes*c.w; gl_Position=c;
}`;
const LINE_F = `
precision highp float; uniform vec3 uColor, uHot; uniform float uFrom, uTo, uTime, uAlpha, uPulses, uSpeed, uBase; varying float vA; varying float vS;
void main(){
  if(vA>uTo||vA<uFrom) discard;
  float edge=1.-smoothstep(.2,1.,abs(vS)), k=fract(vA*uPulses-uTime*uSpeed), pulse=uPulses>0.?pow(k,7.):0., head=smoothstep(uTo-.05,uTo,vA)*step(uTo,.999);
  vec3 col=mix(uColor,uHot,clamp(pulse+head,0.,1.))*(uBase+pulse*2.4+head*2.6);
  gl_FragColor=vec4(col,edge*uAlpha*clamp(uBase+pulse+head,0.,1.));
}`;
const lines = [];
export const setLineRes = (w, h) => lines.forEach(m => m.uniforms.uRes.value.set(w, h));
export function line(points, { width = 3, color = C.gold, hot = C.amber, base = .8, pulses = 0, speed = .25, closed = false, alpha = 1 } = {}) {
  const P = points.map(p => p.isVector3 ? p : new THREE.Vector3(...p)); if (closed) P.push(P[0].clone());
  const n = P.length, len = [0]; for (let i = 1; i < n; i++) len.push(len[i - 1] + P[i].distanceTo(P[i - 1]));
  const pos = [], prev = [], next = [], side = [], along = [], idx = [];
  for (let i = 0; i < n; i++) {
    const a = i ? P[i - 1] : closed ? P[n - 2] : P[i].clone().multiplyScalar(2).sub(P[1]), b = i < n - 1 ? P[i + 1] : closed ? P[1] : P[i].clone().multiplyScalar(2).sub(P[i - 1]);
    for (const s of [-1, 1]) { pos.push(P[i].x, P[i].y, P[i].z); prev.push(a.x, a.y, a.z); next.push(b.x, b.y, b.z); side.push(s); along.push(len[i] / (len[n - 1] || 1)); }
    if (i < n - 1) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('prev', new THREE.Float32BufferAttribute(prev, 3)); g.setAttribute('next', new THREE.Float32BufferAttribute(next, 3));
  g.setAttribute('side', new THREE.Float32BufferAttribute(side, 1)); g.setAttribute('along', new THREE.Float32BufferAttribute(along, 1)); g.setIndex(idx);
  const m = new THREE.ShaderMaterial({
    vertexShader: LINE_V, fragmentShader: LINE_F, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uRes: { value: new THREE.Vector2(1280, 720) }, uWidth: { value: width }, uColor: { value: new THREE.Color(color) }, uHot: { value: new THREE.Color(hot) }, uFrom: { value: 0 }, uTo: { value: 1 }, uTime: { value: 0 }, uAlpha: { value: alpha }, uPulses: { value: pulses }, uSpeed: { value: speed }, uBase: { value: base } }
  });
  lines.push(m);
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.points = P; mesh.u = m.uniforms; return mesh;
}
/* Round glowing points with a size in world units. */
export function dots(pos, { color = C.cream, size = .02, sizes = null, colors = null, alpha = 1, twinkle = 0, min = 1, blending = THREE.AdditiveBlending, fade = 0 } = {}) {
  const g = new THREE.BufferGeometry(), n = pos.length / 3;
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aSize', new THREE.Float32BufferAttribute(sizes || new Float32Array(n).fill(1), 1));
  const c = new THREE.Color(color), col = colors || new Float32Array(n * 3).map((_, i) => [c.r, c.g, c.b][i % 3]);
  g.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending,
    uniforms: { uSize: { value: size }, uScale: { value: 700 }, uAlpha: { value: alpha }, uTime: { value: 0 }, uTw: { value: twinkle }, uMin: { value: min }, uBack: { value: fade } },
    vertexShader: `attribute float aSize; attribute vec3 aColor; uniform float uSize,uScale,uTime,uTw,uMin,uBack; varying vec3 vC; varying float vK;
      void main(){ vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; float s=uSize*aSize*uScale/max(-mv.z,.01); gl_PointSize=max(s,uMin); vK=min(1.,s/uMin);
        vC=aColor*(1.-uTw+uTw*(.5+.5*sin(uTime*1.7+position.x*37.+position.y*91.+position.z*53.)));
        if(uBack>0.){ vec3 nn=normalize(normalMatrix*normalize(position)); vec3 vv=normalize(-mv.xyz); vK*=smoothstep(-.02,.35,dot(nn,vv)); } }`,
    fragmentShader: `precision highp float; uniform float uAlpha; varying vec3 vC; varying float vK; void main(){ float d=length(gl_PointCoord-.5); float a=1.-smoothstep(.32,.5,d); if(a<.01) discard; gl_FragColor=vec4(vC*a*uAlpha*vK,a*uAlpha*vK); }`
  });
  points.push(m);
  const p = new THREE.Points(g, m); p.frustumCulled = false; p.u = m.uniforms; return p;
}
const points = [];
export const setTime = t => { lines.forEach(m => { m.uniforms.uTime.value = t; }); points.forEach(m => { m.uniforms.uTime.value = t; }); };
export const setPointScale = s => points.forEach(m => { m.uniforms.uScale.value = s; });

/* Soft glow: a picture-free radial sprite, always facing the camera. */
export function glow(color = C.amber, size = 1, strength = 1) {
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uC: { value: new THREE.Color(color) }, uK: { value: strength }, uS: { value: size } },
    vertexShader: 'uniform float uS; varying vec2 v; void main(){ v=uv-.5; vec4 mv=modelViewMatrix*vec4(0.,0.,0.,1.); mv.xy+=position.xy*uS; gl_Position=projectionMatrix*mv; }',
    fragmentShader: 'precision highp float; uniform vec3 uC; uniform float uK; varying vec2 v; void main(){ float d=length(v)*2.; float a=pow(max(0.,1.-d),2.6); gl_FragColor=vec4(uC*a*uK,a*min(uK,1.)); }'
  });
  const q = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m); q.frustumCulled = false; q.u = m.uniforms; return q;
}

/* Camera paths: keys {t, p:[x,y,z], l:[x,y,z], f} joined by a smooth curve that does not stop at each key. */
export function flight(keys) {
  const val = k => [...k.p, ...k.l, k.f || 38], V = keys.map(val), T = keys.map(k => k.t), n = keys.length;
  // the slope at a key is held back where the path turns or rests, so the camera never swings past a key
  const sl = (i, j) => (V[i + 1][j] - V[i][j]) / (T[i + 1] - T[i]);
  const tan = (i, j) => { if (i <= 0 || i >= n - 1) return 0; const a = sl(i - 1, j), b = sl(i, j); return a * b <= 0 ? 0 : Math.sign(a) * Math.min(Math.abs((V[i + 1][j] - V[i - 1][j]) / (T[i + 1] - T[i - 1])), 3 * Math.abs(a), 3 * Math.abs(b)); };
  return (t, cam, look) => {
    t = clamp(t, T[0], T[n - 1]); let i = 0; while (i < n - 2 && t > T[i + 1]) i++;
    const h = T[i + 1] - T[i], s = (t - T[i]) / h, s2 = s * s, s3 = s2 * s;
    const o = V[i].map((a, j) => (2 * s3 - 3 * s2 + 1) * a + (s3 - 2 * s2 + s) * h * tan(i, j) + (3 * s2 - 2 * s3) * V[i + 1][j] + (s3 - s2) * h * tan(i + 1, j));
    cam.position.set(o[0], o[1], o[2]); look.set(o[3], o[4], o[5]); cam.fov = o[6];
  };
}
export const NOISE = `
float hash(vec2 p){ p=fract(p*vec2(123.34,345.45)); p+=dot(p,p+34.345); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+17.1; a*=.5; } return s; }`;
