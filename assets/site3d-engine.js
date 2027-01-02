/* Trackstations 3D story: draws the right place for a point in the story, with the light, the gold ring between places, and the camera set beside the text. */
import { THREE, clamp, lerp, span, sspan, ease, setLineRes, setPointScale, setTime } from './site3d-kit.js';
import { studio, globeScene, roadScene, stationScene, quarryScene } from './site3d-scenes.js';
/* Eleven chapters, 0 to 11. from/to: story range, place, its own time range. */
export const CUTS = [[0, 2, 'globe', 0, 2], [2, 5, 'road', 0, 3], [5, 8, 'station', 0, 3], [8, 9, 'quarry', 0, 1], [9, 10, 'station', 4, 5], [10, 11, 'station', 5.02, 6]];
const MAKE = { globe: globeScene, road: roadScene, station: stationScene, quarry: quarryScene }, W = .085;
const QUAD = 'varying vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.,1.); }';
const pass = (f, u) => new THREE.ShaderMaterial({ vertexShader: QUAD, fragmentShader: 'precision highp float; varying vec2 v;\n' + f, uniforms: u, depthTest: false, depthWrite: false });
export function createEngine({ renderer, tier = 2, makeCanvas }) {
  renderer.toneMapping = THREE.NoToneMapping; renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.localClippingEnabled = true; renderer.autoClear = true; renderer.info.autoReset = false;
  const env = studio(renderer), places = {}, flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), qs = new THREE.Scene(); quad.frustumCulled = false; qs.add(quad);
  const rt = (w, h, s = 0, d = false) => new THREE.WebGLRenderTarget(Math.max(2, w | 0), Math.max(2, h | 0), { type: THREE.HalfFloatType, samples: s, depthBuffer: d, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const A = rt(4, 4, tier ? 4 : 0, true), B = rt(4, 4, tier ? 4 : 0, true), LV = tier > 1 ? 6 : tier ? 5 : 0, chain = Array.from({ length: LV }, () => rt(4, 4));
  const U = { a: { value: null }, b: { value: null }, m: { value: null }, px: { value: new THREE.Vector2() }, k: { value: 0 }, asp: { value: 1 }, bloom: { value: 1 }, time: { value: 0 }, c: { value: new THREE.Vector2(.5, .5) }, dark: { value: 0 }, grain: { value: .022 }, side: { value: new THREE.Vector4() } };
  const MIXF = `uniform sampler2D a,b; uniform float k,asp; uniform vec2 c;
    vec3 both(vec2 v, out float ringv){ ringv=0.; if(k<=0.) return texture2D(a,v).rgb; if(k>=1.) return texture2D(b,v).rgb; vec2 q=(v-c)*vec2(asp,1.); float r=length(q), R=k*k*(.62+length(vec2(asp,1.))*.62); float th=.003+.008*sin(k*3.14159);
      vec2 dir=q/max(r,1e-4)/vec2(asp,1.); float lens=exp(-abs(r-R)*16.)*.045; vec3 A=texture2D(a,v+dir*lens).rgb*(1.-.45*k), B=texture2D(b,mix(c,v,mix(.72,1.,k))-dir*lens*.6).rgb; float in_=smoothstep(R+.002,R-.002,r); ringv=(1.-smoothstep(th*.35,th,abs(r-R)))+.10*exp(-abs(r-R)*26.); return mix(A,B,in_); }`;
  const first = pass(`${MIXF} uniform vec2 px; void main(){ float g; vec3 s=vec3(0.); for(int i=0;i<4;i++){ vec2 o=vec2(i<2?-1.:1.,(i==0||i==2)?-1.:1.)*px; vec3 x=both(v+o,g); s+=(x.r+x.g+x.b<1e5)?min(x,vec3(12.)):vec3(0.); } s*=.25; s+=vec3(1.3,.85,.36)*g; float l=max(s.r,max(s.g,s.b)); gl_FragColor=vec4(s*smoothstep(.55,1.5,l)*.9+s*.035,1.); }`, { a: U.a, b: U.b, k: U.k, asp: U.asp, c: U.c, px: { value: new THREE.Vector2() } });
  const down = pass('uniform sampler2D m; uniform vec2 px; void main(){ vec3 s=texture2D(m,v).rgb*4.; for(int i=0;i<4;i++){ vec2 o=vec2(i<2?-1.:1.,(i==0||i==2)?-1.:1.)*px; s+=texture2D(m,v+o).rgb; } gl_FragColor=vec4(s/8.,1.); }', { m: U.m, px: U.px });
  const up = pass('uniform sampler2D m; uniform vec2 px; uniform float w; void main(){ vec3 s=vec3(0.); s+=texture2D(m,v+vec2(-2.,0.)*px).rgb+texture2D(m,v+vec2(2.,0.)*px).rgb+texture2D(m,v+vec2(0.,2.)*px).rgb+texture2D(m,v+vec2(0.,-2.)*px).rgb; s+=2.*(texture2D(m,v+vec2(-1.,1.)*px).rgb+texture2D(m,v+vec2(1.,1.)*px).rgb+texture2D(m,v+vec2(1.,-1.)*px).rgb+texture2D(m,v+vec2(-1.,-1.)*px).rgb); gl_FragColor=vec4(s/12.*w,1.); }', { m: U.m, px: U.px, w: { value: 1 } }); up.blending = THREE.AdditiveBlending; up.transparent = true;
  const last = pass(`${MIXF} uniform sampler2D m; uniform float bloom,time,dark,grain; uniform vec4 side;
    vec3 aces(vec3 x){ const mat3 I=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777), O=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602); x=I*(x/.6); x=(x*(x+.0245786)-.000090537)/(x*(.983729*x+.432951)+.238081); return clamp(O*x,0.,1.); }
    float h(vec2 p){ p=fract(p*vec2(443.897,441.423)); p+=dot(p,p.yx+19.19); return fract((p.x+p.y)*p.x); }
    void main(){ float g; vec3 c=both(v,g); if(!(c.r+c.g+c.b<1e5)) c=vec3(0.); c+=vec3(2.6,1.75,.8)*g; c+=texture2D(m,v).rgb*bloom; vec2 q=(v-.5)*vec2(min(asp,1.5),1.); c*=1.-.42*smoothstep(.28,1.0,length(q)); float sh=max(smoothstep(side.y,side.x,v.x)*step(.001,abs(side.y-side.x)),smoothstep(side.w,side.z,v.y)*step(.001,abs(side.w-side.z))); c*=1.-.62*sh; c=aces(c*1.04); c=mix(c,vec3(0.),dark); c=mix(c*12.92,1.055*pow(max(c,vec3(1e-5)),vec3(1./2.4))-.055,step(.0031308,c)); c+=(h(v*vec2(917.,511.)+fract(time)*7.)-.5)*grain; gl_FragColor=vec4(c,1.); }`, { a: U.a, b: U.b, m: { value: null }, k: U.k, asp: U.asp, c: U.c, bloom: U.bloom, time: U.time, dark: U.dark, grain: U.grain, side: U.side });
  const draw = (mat, to) => { quad.material = mat; renderer.setRenderTarget(to); renderer.render(qs, flat); };
  let w = 4, h = 4, dpr = 1, rtl = true, mid = false; const v3 = new THREE.Vector3();
  const place = k => places[k] || (places[k] = MAKE[k]({ env, tier, makeCanvas }));
  // the camera: wider on a narrow screen, and the subject moved away from the text
  const aim = (s, t, time) => {
    s.update(t, time); const c = s.cam, asp = w / h, half = Math.tan(c.fov * Math.PI / 360) * (asp < 1.5 ? Math.pow(1.5 / asp, asp < 1 ? .74 : .9) : 1); c.fov = Math.atan(half) * 360 / Math.PI; c.aspect = asp; c.lookAt(s.look);
    const wide = asp > 1.05, dx = wide && !mid ? (rtl ? 1 : -1) * w * (s.shift ? s.shift(t, rtl) : 1) * .165 : 0, dy = wide ? 0 : h * (s.lift ? s.lift(t, h) : .13); c.zoom = !wide && s.zoom ? s.zoom(t, h) : 1; c.setViewOffset(w, h, dx, dy, w, h); c.updateProjectionMatrix(); c.updateMatrixWorld(true);
    setPointScale(h * dpr / (2 * half));
  };
  const shot = (cut, p, time, to) => { const s = place(cut[2]); aim(s, clamp(cut[3] + (p - cut[0]), cut[3], cut[4]), time); renderer.setRenderTarget(to); renderer.clear(); renderer.render(s.scene, s.cam); return s; };
  const api = {
    place, places, tier,
    ready: p => CUTS.filter(c => p > c[0] - W * 1.5 && p < c[1] + W * 1.5).every(c => places[c[2]]),
    /* soft edges cost a phone the most: the page turns them off first when frames come late */
    get soft() { return A.samples > 0; },
    plain() { A.samples = B.samples = 0; A.dispose(); B.dispose(); },
    size(cw, ch, ratio) { w = cw; h = ch; dpr = ratio; renderer.setPixelRatio(1); const a = Math.round(cw * ratio), b = Math.round(ch * ratio); renderer.setSize(a, b, false); A.setSize(a, b); B.setSize(a, b); chain.forEach((r, i) => r.setSize(a >> (i + 1), b >> (i + 1))); setLineRes(cw, ch); U.asp.value = cw / ch; },
    dir(r) { rtl = r; },
    still(centre) { mid = centre; U.grain.value = centre ? 0 : .022; },
    async warm(k) { const cut = CUTS.find(c => c[2] === k), s = place(k); aim(s, cut[3] + .5, 0); await renderer.compileAsync(s.scene, s.cam); renderer.setRenderTarget(B); renderer.render(s.scene, s.cam); renderer.setRenderTarget(null); },
    frame(p, time) {
      renderer.info.reset(); setTime(time); U.time.value = time; p = clamp(p, 0, 10.999); let i = CUTS.findIndex(c => p < c[1]); let k = 0, s, main;
      const near = i > 0 && p < CUTS[i][0] + W ? i : i < CUTS.length - 1 && p > CUTS[i][1] - W ? i + 1 : 0;
      if (near) { k = span(p, CUTS[near][0] - W, CUTS[near][0] + W); const first_ = shot(CUTS[near - 1], p, time, A); if (k > .5) main = null; const sA = first_, tA = k <= .5 ? api.read(sA) : null; const sB = shot(CUTS[near], p, time, B); s = k > .5 ? sB : sA; api.out = k > .5 ? api.read(sB) : tA; }
      else { s = shot(CUTS[i], p, time, A); api.out = api.read(s); }
      U.a.value = A.texture; U.b.value = B.texture; U.k.value = k; const wide = w / h > 1.05, sx = mid ? 0 : .165; U.c.value.set(wide ? .5 + (rtl ? -1 : 1) * sx : .5, wide ? .5 : .63); U.side.value.set(...(wide && mid ? [0, 0, 0, 0] : wide ? (rtl ? [1.02, .52, 0, 0] : [-.02, .48, 0, 0]) : [0, 0, -.02, .5]));
      if (LV) { first.uniforms.px.value.set(.5 / chain[0].width, .5 / chain[0].height); draw(first, chain[0]); for (let j = 1; j < LV; j++) { U.m.value = chain[j - 1].texture; U.px.value.set(1 / chain[j - 1].width, 1 / chain[j - 1].height); draw(down, chain[j]); } renderer.autoClear = false; for (let j = LV - 1; j > 0; j--) { U.m.value = chain[j].texture; U.px.value.set(1 / chain[j].width, 1 / chain[j].height); up.uniforms.w.value = .82; draw(up, chain[j - 1]); } renderer.autoClear = true; last.uniforms.m.value = chain[0].texture; U.bloom.value = .36 * (s.glow || 1); } else { U.bloom.value = 0; last.uniforms.m.value = A.texture; }
      draw(last, null); return api.out;
    },
    read(s) { const o = {}, T = s.tags(); for (const n in T) { const g = T[n]; if (g.a > .01) { v3.copy(g.at).project(s.cam); if (v3.z < 1) o[n] = { x: (v3.x * .5 + .5) * w, y: (.5 - v3.y * .5) * h, a: g.a, on: g.on }; } } return { tags: o, data: s.data ? s.data(0, U.time.value) : {} }; }
  };
  return api;
}
