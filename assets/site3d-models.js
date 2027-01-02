/* Trackstations 3D story: the models, all drawn in code. The trucks are an invented design with no real maker's badge. Units are metres, x points forward. */
import { THREE, C, Build, box, cyl, rbox, poly, rod, lerp, clamp, rng, glow } from './site3d-kit.js';
const PI = Math.PI, H = PI / 2;

export function materials(env) {
  const std = o => { const m = new THREE.MeshStandardMaterial(o); m.envMap = env; if (o.envMapIntensity == null) m.envMapIntensity = 1; return m; };
  return {
    paint: std({ color: 0xf1e9da, metalness: .25, roughness: .3 }), body: std({ color: 0x0f4a3a, metalness: .4, roughness: .38 }), trim: std({ color: 0xd4af6a, metalness: .9, roughness: .28 }),
    dark: std({ color: 0x141a19, metalness: .4, roughness: .55 }), black: std({ color: 0x07090a, metalness: .2, roughness: .7 }), rubber: std({ color: 0x0c0e0e, metalness: 0, roughness: .92 }),
    metal: std({ color: 0xaab2ae, metalness: .95, roughness: .32 }), glass: std({ color: 0x35504e, metalness: 1, roughness: .1, envMapIntensity: 1.5 }),
    lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff2d6).multiplyScalar(3.2) }), amber: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffa63d).multiplyScalar(2) }), red: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2a1a).multiplyScalar(2.2) }),
    gold: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xdba044).multiplyScalar(1.15) }), jade: new THREE.MeshBasicMaterial({ color: new THREE.Color(C.mint).multiplyScalar(1.5) }),
    earth: std({ color: 0x8a6a45, metalness: 0, roughness: 1, envMapIntensity: .5 }), yellow: std({ color: 0xd99a2b, metalness: .3, roughness: .4 })
  };
}

/* ---- cab: a skin stretched over cross sections, with a gently curved front ---- */
const HW = 1.24;
const CAB = [[.98, 2.3], [1.3, 2.35], [1.65, 2.345], [1.98, 2.3], [2.45, 2.17], [2.92, 2.02], [3.08, 1.93], [3.3, 1.74, .99], [3.5, 1.46, .97], [3.66, 1.12, .93], [3.75, .8, .88], [3.79, .45, .82]];
const front = (levels, y) => { let i = 0; while (i < levels.length - 2 && y > levels[i + 1][0]) i++; const [a, b] = [levels[i], levels[i + 1]]; return lerp(a[1], b[1], clamp((y - a[0]) / (b[0] - a[0]))); };
const nose = (x, z, hw, r = .3, bulge = .1) => { const q = Math.abs(z) - (hw - r); return x - bulge * (z / hw) ** 2 - (q > 0 ? r - Math.sqrt(Math.max(0, r * r - q * q)) : 0); };
function skin(levels, { xb = 0, hw = HW, r = .3, bulge = .1, nz = 22, cap = true } = {}) {
  const zs = []; for (let i = 0; i <= nz; i++) zs.push(hw * Math.cos(PI * i / nz)); // from +z round the front to -z, denser at the corners
  const ring = ([y, x, k = 1]) => [[xb, y, hw * k], [(xb + x) * .5, y, hw * k], ...zs.map(z => [nose(x, z, hw, r, bulge), y, z * k]), [(xb + x) * .5, y, -hw * k], [xb, y, -hw * k]];
  const R = levels.map(ring), P = [], I = [], m = R[0].length; R.forEach(a => a.forEach(p => P.push(...p)));
  for (let j = 0; j < R.length - 1; j++) for (let i = 0; i < m - 1; i++) { const a = j * m + i, b = a + 1, c = a + m, d = b + m; I.push(a, b, c, b, d, c); }
  if (cap) { const top = R[R.length - 1], k = P.length / 3; P.push((xb + top[10][0]) / 2, top[0][1] + .02, 0); for (let i = 0; i < m - 1; i++) I.push((R.length - 1) * m + i, (R.length - 1) * m + i + 1, k); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals();
  return g.toNonIndexed();
}
/* A piece of the same skin, lifted off a little: windscreen, grille, lamps. */
function patch(levels, y0, y1, z0, z1, off = .012, { nz = 14, ny = 4, hw = HW, r = .3, bulge = .1, depth = 0 } = {}) {
  const P = [], I = []; for (let j = 0; j <= ny; j++) for (let i = 0; i <= nz; i++) { const y = lerp(y0, y1, j / ny), z = lerp(z0, z1, i / nz); P.push(nose(front(levels, y), z, hw, r, bulge) + off, y, z); }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nz; i++) { const a = j * (nz + 1) + i, b = a + 1, c = a + nz + 1, d = c + 1; I.push(a, c, b, b, c, d); }
  if (depth) { const n = (nz + 1) * (ny + 1), E = []; for (let i = 0; i < n; i++) P.push(P[i * 3] - depth, P[i * 3 + 1], P[i * 3 + 2]);
    for (let i = 0; i < nz; i++) { E.push([i, i + 1], [(ny) * (nz + 1) + i + 1, ny * (nz + 1) + i]); } for (let j = 0; j < ny; j++) { E.push([(j + 1) * (nz + 1), j * (nz + 1)], [j * (nz + 1) + nz, (j + 1) * (nz + 1) + nz]); }
    E.forEach(([a, b]) => I.push(a, b, a + n, b, b + n, a + n)); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); const o = g.toNonIndexed(); o.computeVertexNormals(); if (!depth) { g.computeVertexNormals(); return g.toNonIndexed(); } return o;
}
const BUMP = [[.4, 2.34], [.48, 2.43], [.74, 2.46], [.98, 2.42], [1.04, 2.36]];
function cab(b) {
  b.add('paint', skin(CAB)); b.add('paint', poly([[-HW, .98], [HW, .98], [HW, 3.1], [HW * .97, 3.5], [HW * .88, 3.75], [HW * .8, 3.79], [-HW * .8, 3.79], [-HW * .88, 3.75], [-HW * .97, 3.5], [-HW, 3.1]], .04, 0), [.0, 0, 0], [0, H, 0]); b.add('dark', box(2.2, .1, 2.3), [1.1, .96, 0]);
  b.add('paint', skin(BUMP, { xb: 2.02, r: .34 }));
  b.add('glass', patch(CAB, 2.0, 2.94, -1.12, 1.12, .016, { nz: 24, ny: 8 }));
  b.add('dark', patch(CAB, 2.95, 3.12, -1.14, 1.14, .15, { nz: 18, ny: 2, depth: .05 })); // sun visor
  b.add('black', patch(CAB, 1.1, 1.9, -.86, .86, .014, { nz: 16, ny: 6 }));
  for (let i = 0; i < 6; i++) b.add(i === 5 ? 'trim' : 'metal', patch(CAB, 1.15 + i * .125, 1.15 + i * .125 + (i === 5 ? .06 : .04), -.82, .82, .05, { nz: 14, ny: 1, depth: .04 }));
  b.add('black', patch(BUMP, .52, .66, -.72, .72, .012, { r: .34 }));
  for (const s of [1, -1]) {
    const z = (a, c) => s > 0 ? [a, c] : [-c, -a];
    b.add('black', patch(BUMP, .68, .95, ...z(.72, 1.18), .012, { r: .34, nz: 12 })); b.add('lamp', patch(BUMP, .74, .86, ...z(.78, .98), .022, { r: .34, nz: 6, ny: 2 }));
    b.add('lamp', patch(BUMP, .895, .93, ...z(.74, 1.17), .024, { r: .34, nz: 12, ny: 1 })); b.add('amber', patch(BUMP, .74, .84, ...z(1.08, 1.17), .022, { r: .34, nz: 4, ny: 1 }));
    // side window, door lines, handle
    const w = [[.78, 2.05], [1.82, 2.05], [1.62, 2.82], [.78, 2.86]]; b.add('glass', poly(w, .02, .005), [0, 0, s * (HW + .006)]);
    b.add('dark', box(.015, 1.72, .012), [.7, 1.95, s * (HW + .003)]); b.add('dark', box(1.2, .015, .012), [1.3, 1.1, s * (HW + .003)]); b.add('trim', rbox(.2, .05, .04, .02), [.86, 1.92, s * (HW + .02)]);
    b.add('trim', box(2.0, .035, .012), [1.05, 1.62, s * (HW + .004)]);
    // mirrors
    b.add('dark', rod([1.86, 2.95, s * 1.2], [1.98, 2.86, s * 1.5], .025)); b.add('dark', rbox(.14, .62, .26, .05), [2.0, 2.55, s * 1.53]); b.add('dark', rod([1.86, 2.2, s * 1.22], [1.98, 2.3, s * 1.5], .02)); b.add('metal', box(.01, .52, .2), [1.925, 2.55, s * 1.53]);
    // wheel arch, steps, side skirt
    b.add('dark', cyl(.72, .34, 28, .72, true, H, PI), [1.3, .56, s * 1.1], [H, 0, 0]); b.add('black', box(.34, .6, .3), [.45, .72, s * 1.06]); b.add('metal', box(.3, .03, .32), [.45, .56, s * 1.07]); b.add('metal', box(.3, .03, .32), [.45, .84, s * 1.07]);
    b.add('paint', box(.36, .42, .1), [2.02, .72, s * 1.18]);
  }
  b.add('black', box(1.7, .7, 1.9), [1.2, .85, 0]);
  for (let i = -2; i <= 2; i++) b.add('amber', rbox(.07, .05, .14, .02), [1.2 - Math.abs(i) * .02, 3.66, i * .42]); // roof lamps
  b.add('metal', rod([.5, 3.7, .75], [.45, 4.55, .75], .012)); b.add('trim', new THREE.TorusGeometry(.13, .022, 8, 28), [2.41, 1.62, 0], [0, H, 0]);
}
/* Tyre and rim as one shape, drawn once and repeated for every wheel. */
export function wheelGeo(w = .32, R = .52) {
  const b = new Build(), h = w / 2, V = (r, y) => new THREE.Vector2(r, y);
  b.add('rubber', new THREE.LatheGeometry([V(.31, -h), V(R - .07, -h), V(R, -h * .62), V(R, -h * .2), V(R - .025, -h * .14), V(R - .025, h * .14), V(R, h * .2), V(R, h * .62), V(R - .07, h), V(.31, h)], 26), [0, 0, 0], [H, 0, 0]);
  for (const k of [1, -1]) { const L = [V(.315, k * h * .96), V(.285, k * h * .98), V(.25, k * h * .6), V(.165, k * h * .5), V(.145, k * h * .8), V(0, k * h * .88)]; b.add('metal', new THREE.LatheGeometry(k > 0 ? L : L.reverse(), 22), [0, 0, 0], [H, 0, 0]); for (let i = 0; i < 8; i++) b.add('dark', cyl(.02, .05, 5), [Math.cos(i * PI / 4) * .207, Math.sin(i * PI / 4) * .207, k * h * .6], [H, 0, 0]); }
  return b.geometries();
}
function wheels(list, mats, w) {
  const g = new THREE.Group(), geo = wheelGeo(w), ims = Object.keys(geo).map(k => { const m = new THREE.InstancedMesh(geo[k], mats[k], list.length); m.frustumCulled = false; m.name = k; g.add(m); return m; }), M = new THREE.Matrix4(), q = new THREE.Quaternion(), ax = new THREE.Vector3(0, 0, 1), one = new THREE.Vector3(1, 1, 1);
  g.roll = d => { q.setFromAxisAngle(ax, -d / .52); list.forEach((p, i) => { M.compose(new THREE.Vector3(...p), q, one); ims.forEach(m => m.setMatrixAt(i, M)); }); ims.forEach(m => { m.instanceMatrix.needsUpdate = true; }); };
  g.roll(0); return g;
}
function chassis(b, x0, x1) {
  const L = x1 - x0, m = (x0 + x1) / 2; b.both('dark', box(L, .24, .09), [m, .88, .42]); for (let x = x0 + .4; x < x1; x += 1.3) b.add('dark', box(.1, .2, .8), [x, .88, 0]);
}
const axle = (b, x) => { b.add('dark', cyl(.09, 2.1, 10), [x, .52, 0], [H, 0, 0]); b.add('dark', new THREE.SphereGeometry(.22, 12, 8), [x, .52, 0]); };

/* ---- road truck: cab, tractor and a box trailer with the Trackstations mark on its side ---- */
export function roadTruck(mats) {
  const g = new THREE.Group(), b = new Build(); cab(b); chassis(b, -4.5, 1.9);
  b.both('metal', cyl(.34, 1.35, 24), [-.85, .74, .98], [0, 0, H]); b.both('dark', box(.05, .72, .72), [-.45, .74, .98]); b.both('dark', box(.05, .72, .72), [-1.25, .74, .98]);
  b.add('dark', cyl(.55, .1, 28), [-3.1, 1.16, 0]); b.add('metal', cyl(.11, 2.1, 14), [-.22, 2.1, .95]); axle(b, 1.3);
  for (const x of [-2.5, -3.85]) { axle(b, x); b.both('black', cyl(.64, .62, 20, .64, true, H, PI), [x, .56, .95], [H, 0, 0]); }
  // trailer
  const X0 = -14.2, X1 = -.62, L = X1 - X0, mx = (X0 + X1) / 2;
  b.add('body', rbox(L, 2.72, 2.56, .07), [mx, 2.68, 0]); b.add('dark', box(L - .3, .2, 1.1), [mx - .1, 1.18, 0]);
  for (let i = 0; i < 30; i++) b.both('body', box(.06, 2.38, .035), [X0 + .25 + i * (L - .5) / 29, 2.68, 1.285]);
  b.both('trim', box(L - .1, .07, .03), [mx, 1.38, 1.285]); b.both('trim', box(L - .1, .05, .03), [mx, 3.96, 1.285]);
  for (let i = 0; i < 9; i++) b.both('amber', rbox(.13, .045, .03, .012), [X0 + .8 + i * 1.55, 1.27, 1.29]);
  b.add('body', box(.03, 2.5, .03), [X0 - .02, 2.68, 0]); for (const z of [-.62, -.3, .3, .62]) b.add('metal', rod([X0 - .05, 1.45, z], [X0 - .05, 3.9, z], .018)); b.add('red', box(.03, .06, 2.1), [X0 - .03, 3.9, 0]);
  b.both('red', rbox(.05, .14, .5, .02), [X0 - .04, 1.12, .9]); b.add('dark', box(.08, .2, 2.4), [X0, .72, 0]); b.both('dark', box(.09, .9, .09), [-5.1, .72, .8]); b.both('dark', box(.3, .05, .3), [-5.1, .28, .8]);
  b.both('body', box(4.4, .62, .04), [-7.4, .82, 1.2]); b.both('trim', box(4.4, .03, .05), [-7.4, .52, 1.2]);
  for (const x of [-10.1, -11.4, -12.7]) { axle(b, x); b.both('black', cyl(.63, .6, 20, .63, true, PI * .62, PI * .76), [x, .56, .95], [H, 0, 0]); }
  g.add(b.group(mats));
  const W = []; for (const s of [1, -1]) { W.push([1.3, .52, s * 1.06]); for (const x of [-2.5, -3.85, -10.1, -11.4, -12.7]) { W.push([x, .52, s * 1.08], [x, .52, s * .74]); } }
  const wh = wheels(W, mats); g.add(wh); g.roll = wh.roll;
  // the mark on the side
  const mark = logoMark(mats, { flat: true }); for (const s of [1, -1]) { const m = mark.clone(); m.scale.setScalar(.0215); m.position.set(-5.2, 2.98, s * 1.31); if (s < 0) m.rotation.y = PI; g.add(m); }
  // a small dark box on the dashboard side, where the tracker sits
  g.trackerAt = new THREE.Vector3(1.55, 1.72, .0);
  return g;
}

/* ---- tipper: same cab, an open steel body, and a load that fills up ---- */
export function dumper(mats) {
  const g = new THREE.Group(), b = new Build(); cab(b); chassis(b, -5.9, 1.9); b.both('metal', cyl(.3, 1.0, 22), [-.75, .74, .98], [0, 0, H]); b.add('metal', cyl(.1, 1.9, 14), [-.2, 2.0, .98]);
  const X = [1.3, -.1 - 1.9, -3.5, -4.85]; X.forEach(x => axle(b, x)); g.add(b.group(mats));
  const t = new Build(), x0 = -5.95, x1 = -.32, sl = .16, y0 = 1.3, y1 = 2.72, zb = 1.12, zt = 1.28;
  // body sides lean out a little
  const side = s => { const a = new THREE.BufferGeometry(), q = [[x0, y0, zb], [x1, y0, zb], [x1 + sl, y1, zt], [x0 - sl, y1, zt]].map(p => [p[0], p[1], p[2] * s]), P = s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]; a.setAttribute('position', new THREE.Float32BufferAttribute([...P.flatMap(i => q[i]), ...P.slice().reverse().flatMap(i => [q[i][0], q[i][1], q[i][2] - s * .05])], 3)); a.computeVertexNormals(); return a; };
  t.add('body', side(1)); t.add('body', side(-1)); t.add('body', box(x1 - x0, .08, 2.24), [(x0 + x1) / 2, y0, 0]);
  t.add('body', poly([[-zb, y0], [zb, y0], [zt, y1 + .1], [-zt, y1 + .1]], .07, .01), [x1 + .1, 0, 0], [0, H, 0]); t.add('body', poly([[-zb, y0], [zb, y0], [zt, y1 - .2], [-zt, y1 - .2]], .07, .01), [x0 - .06, 0, 0], [0, H, 0]);
  for (let i = 0; i < 9; i++) for (const s of [1, -1]) { const x = x0 + .3 + i * .64; t.add('body', rod([x, y0 - .05, s * (zb + .05)], [x, y1, s * (zt + .03)], .05, 6)); }
  for (const s of [1, -1]) { t.add('trim', rod([x0 - sl, y1, s * zt], [x1 + sl, y1, s * zt], .06, 8)); t.add('dark', box(x1 - x0, .16, .1), [(x0 + x1) / 2, y0 - .14, s * .42]); }
  t.add('body', box(1.25, .07, 2.5), [x1 + .62, y1 + .36, 0], [0, 0, .06]); t.add('body', box(.07, .34, 2.5), [x1 + .1, y1 + .2, 0]); t.both('red', rbox(.05, .14, .4, .02), [x0 - .16, 1.05, .85]);
  const tip = t.group(mats); g.add(tip); g.tip = tip;
  // the load
  const nx = 26, nz = 12, lg = new THREE.PlaneGeometry(x1 - x0 - .1, 2.3, nx, nz); lg.rotateX(-H); const r = rng(7), base = [], P = lg.attributes.position; for (let i = 0; i < P.count; i++) base.push(r());
  const load = new THREE.Mesh(lg, mats.earth); load.position.set((x0 + x1) / 2, y0 + .05, 0); tip.add(load); const Lx = (x1 - x0) / 2;
  g.fill = k => { for (let i = 0; i < P.count; i++) { const x = P.getX(i) / Lx, z = P.getZ(i) / 1.15, hill = Math.max(0, 1 - x * x * .55 - z * z * .45); P.setY(i, k * (1.05 + .62 * hill + .22 * base[i])); } P.needsUpdate = true; lg.computeVertexNormals(); load.visible = k > .01; };
  g.fill(0);
  const W = []; for (const s of [1, -1]) { W.push([X[0], .52, s * 1.06], [X[1], .52, s * 1.06]); for (const x of X.slice(2)) W.push([x, .52, s * 1.08], [x, .52, s * .74]); }
  const wh = wheels(W, mats); g.add(wh); g.roll = wh.roll; return g;
}

/* ---- excavator with a working arm: set(turn, reach, height, curl) ---- */
export function excavator(mats) {
  const g = new THREE.Group(), b = new Build(), E = mats;
  for (const s of [1, -1]) {
    b.add('rubber', rbox(4.3, .86, .6, .4), [0, .46, s * 1.25]); b.add('dark', rbox(3.6, .44, .64, .2), [0, .46, s * 1.25]); for (let i = 0; i < 6; i++) b.add('metal', cyl(.15, .68, 14), [-1.5 + i * .6, .36, s * 1.25], [H, 0, 0]);
    for (let i = 0; i < 22; i++) { b.add('dark', box(.1, .05, .64), [-1.75 + i * .167, .9, s * 1.25]); b.add('dark', box(.1, .05, .64), [-1.75 + i * .167, .03, s * 1.25]); }
  }
  b.add('dark', box(2.2, .4, 2), [0, .62, 0]); b.add('dark', cyl(.85, .24, 28), [0, .98, 0]); g.add(b.group(E));
  const top = new THREE.Group(); top.position.y = 1.1; g.add(top); const h = new Build();
  h.add('yellow', rbox(3.3, 1.0, 2.6, .12), [-.75, .6, 0]); h.add('yellow', rbox(1.0, 1.15, 2.7, .3), [-2.25, .68, 0]); h.add('dark', box(1.5, .04, 2.1), [-1.3, 1.13, 0]); for (let i = 0; i < 6; i++) h.add('black', box(.8, .05, .02), [-2.0, .5 + i * .1, 1.36]);
  h.add('yellow', rbox(1.5, 1.75, 1.0, .1), [.35, 1.35, .82]); h.add('glass', poly([[-.3, .4], [1.02, .4], [.86, 1.95], [-.3, 1.95]], 1.04, .01), [.14, .2, .82]); h.add('trim', box(1.0, .05, 1.1), [.35, 2.25, .82]); h.add('lamp', rbox(.06, .1, .2, .02), [1.05, 2.26, .55]); h.add('lamp', rbox(.06, .1, .2, .02), [1.05, 2.26, 1.05]); h.add('metal', cyl(.07, .5, 12), [-1.7, 1.4, -.8]);
  top.add(h.group(E));
  const arm = new THREE.Group(); arm.position.set(.75, .55, -.25); top.add(arm);
  const boom = new THREE.Group(); arm.add(boom); const bb = new Build(); bb.add('yellow', poly([[-.15, -.15], [.25, -.25], [2.5, 1.15], [5.05, .9], [5.1, 1.2], [2.4, 1.85], [-.1, .25]], .42, .03)); bb.add('dark', cyl(.13, .5, 12), [5.05, 1.05, 0], [H, 0, 0]); boom.add(bb.group(E));
  const stick = new THREE.Group(); stick.position.set(5.05, 1.05, 0); boom.add(stick); const sb = new Build(); sb.add('yellow', poly([[-.75, .05], [-.6, .28], [.3, .28], [2.75, .1], [2.75, -.1], [.2, -.22]], .32, .03)); stick.add(sb.group(E));
  const bucket = new THREE.Group(); bucket.position.set(2.72, 0, 0); stick.add(bucket); const kb = new Build(), sh = [[0, .12], [.5, .1], [.95, -.25], [1.1, -.75], [.85, -1.1], [.78, -1.02], [.98, -.72], [.82, -.32], [.45, -.06], [0, -.05]];
  kb.add('dark', poly(sh, 1.25, .01)); kb.both('dark', poly([[0, .1], [.5, .1], [.95, -.25], [1.1, -.75], [.85, -1.1], [.05, -.2]], .05, .005), [0, 0, .62]); for (let i = 0; i < 5; i++) kb.add('metal', box(.22, .05, .1), [.74, -1.16, -.5 + i * .25], [0, 0, 1.1]); bucket.add(kb.group(E));
  const soil = new THREE.Mesh(new THREE.SphereGeometry(.56, 14, 10), mats.earth); soil.position.set(.52, -.42, 0); soil.scale.set(.85, .7, 1.05); bucket.add(soil); g.soil = soil;
  const ram = (r, n) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 12), n); m.matrixAutoUpdate = false; return m; }, rams = [ram(.1, E.dark), ram(.055, E.metal), ram(.09, E.dark), ram(.05, E.metal)]; rams.slice(0, 2).forEach(m => arm.add(m)); rams.slice(2).forEach(m => boom.add(m));
  const put = (m, a, c, f0, f1) => { const A = a.clone().lerp(c, f0), B = a.clone().lerp(c, f1), d = B.clone().sub(A); m.matrix.compose(A.clone().add(B).multiplyScalar(.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()), new THREE.Vector3(1, d.length(), 1)); };
  const v = new THREE.Vector3(), w = new THREE.Vector3();
  g.set = (turn, lift, reach, curl, full) => {
    top.rotation.y = turn; boom.rotation.z = lift; stick.rotation.z = reach; bucket.rotation.z = curl; soil.visible = full > .02; soil.scale.set(.85 * full, .7 * full, 1.05 * full); boom.updateMatrix(); stick.updateMatrix();
    v.set(.35, -.5, 0); w.set(2.3, 1.15, 0).applyMatrix4(boom.matrix); put(rams[0], v, w, 0, .6); put(rams[1], v, w, .55, 1); v.set(2.7, 1.8, 0); w.set(-.6, .2, 0).applyMatrix4(stick.matrix); put(rams[2], v, w, 0, .6); put(rams[3], v, w, .55, 1);
  };
  g.bucketAt = o => { g.updateMatrixWorld(true); return bucket.localToWorld(o.set(.6, -.9, 0)); };
  g.set(0, .2, -1.2, -.4, 0); return g;
}

/* ---- the tracking device: an invented little box with a harness, lamps and the gold ring ---- */
export function tracker(mats) {
  const g = new THREE.Group(), b = new Build();
  b.add('dark', rbox(1.5, .9, .34, .09, 4)); b.add('black', rbox(1.34, .74, .05, .06), [0, 0, .17]); b.add('dark', rbox(.5, .5, .24, .05), [-.9, 0, 0]); b.add('metal', box(.08, .36, .16), [-1.16, 0, 0]);
  for (const s of [1, -1]) { b.add('dark', rbox(.24, .24, .1, .06), [.82, s * .28, -.1]); b.add('metal', cyl(.05, .12, 12), [.86, s * .28, -.05], [H, 0, 0]); }
  b.add('gold', new THREE.TorusGeometry(.2, .018, 10, 48), [.22, -.02, .2]); for (let i = 0; i < 6; i++) b.add('metal', box(.05, .012, .01), [-.5, -.2 + i * .07, .2]);
  const body = b.group(mats); g.add(body);
  const wires = [['trim', .2], ['red', .1], ['jade', 0], ['metal', -.1], ['rubber', -.2]]; wires.forEach(([m, y], i) => { const c = new THREE.CatmullRomCurve3([[-1.15, y, .02], [-1.5, y * 1.1, .03], [-2.0, y * 1.6 - .1, .1 * (i - 2)], [-2.7, y * 2 - .5, .2 * (i - 2)], [-3.6, -1.2 + y, .3 * (i - 2)]].map(p => new THREE.Vector3(...p))); g.add(new THREE.Mesh(new THREE.TubeGeometry(c, 40, .035, 8), m === 'red' ? new THREE.MeshStandardMaterial({ color: 0x8c2a1e, roughness: .6 }) : m === 'jade' ? new THREE.MeshStandardMaterial({ color: 0x1e7a5c, roughness: .6 }) : mats[m])); });
  g.leds = [[.52, .24, C.mint], [.52, .1, C.amber]].map(([x, y, c]) => { const m = new THREE.Mesh(new THREE.SphereGeometry(.028, 12, 8), new THREE.MeshBasicMaterial({ color: c })); m.position.set(x, y, .2); const k = glow(c, .5, 1); k.position.set(x, y, .4); g.add(m, k); return k; });
  return g;
}

/* ---- the mark: the pin and its ring, with the exact proportions of the logo file ---- */
export const PIN_TIP = -56.99; // distance from the centre of the pin's head to its tip, in logo units
export function pinShape() {
  const s = new THREE.Shape(), a = Math.atan2(-15.121, -25.627); s.moveTo(-25.627, -15.121); s.absarc(0, 0, 29.756, a, PI - a - PI * 2 + PI * 0, true);
  s.lineTo(2.929, -53.587); s.absarc(0, -51.86, 3.401, -.53, -PI + .53, true); s.lineTo(-25.627, -15.121);
  const h = new THREE.Path(); h.absarc(0, 0, 12.327, 0, PI * 2, false); s.holes.push(h); return s;
}
/* The ring of the logo, as drawn: an ellipse seen from the front, open behind the pin. */
function ringShape() {
  const s = new THREE.Shape(), N = 90, cy = -32.15 - 29.756 + 29.756, out = [], inn = [], e = (rx, ry, x0, y0, list) => { const c = { x: 0, y: 0 }; const t0 = Math.asin(clamp(x0 / rx, -1, 1)), yc = y0 - ry * Math.cos(t0); for (let i = 0; i <= N; i++) { const t = lerp(t0, PI * 2 - t0, i / N); list.push([rx * Math.sin(t) + c.x, yc + ry * Math.cos(t)]); } };
  e(36.132, 13.39, 13.964, 29.756 - 74.26, out); e(27.63, 7.226, 10.614, 29.756 - 79.938, inn); void cy;
  s.moveTo(...out[0]); out.slice(1).forEach(p => s.lineTo(...p)); inn.reverse().forEach(p => s.lineTo(...p)); s.closePath(); return s;
}
export function logoMark(mats, { flat = false, pin = 'paint', ring = 'gold' } = {}) {
  const g = new THREE.Group(), opt = { depth: flat ? .6 : 9, bevelEnabled: !flat, bevelThickness: 1.6, bevelSize: 1.3, bevelOffset: -1.3, bevelSegments: 4, curveSegments: 40 };
  const p = new THREE.ExtrudeGeometry(pinShape(), opt), r = new THREE.ExtrudeGeometry(ringShape(), { ...opt, curveSegments: 4, depth: flat ? .6 : 7 }); if (!flat) { p.translate(0, 0, -4.5); r.translate(0, 0, -3.5); }
  const a = new THREE.Mesh(p, mats[pin]), b = new THREE.Mesh(r, mats[ring]); a.name = 'pin'; b.name = 'ring'; g.add(a, b); return g;
}
export function pinSolid(mat, depth = 12) { const g = new THREE.ExtrudeGeometry(pinShape(), { depth, bevelEnabled: true, bevelThickness: 2, bevelSize: 1.6, bevelOffset: -1.6, bevelSegments: 4, curveSegments: 48 }); g.translate(0, 0, -depth / 2); return new THREE.Mesh(g, mat); }
/* The same ring lying flat in space: a bevelled band. open = the gap of the logo, in radians. */
export function flatRing(mat, R = 3, r = 2.3, h = .1, open = 0) {
  const s = new THREE.Shape(); if (open) { s.absarc(0, 0, R, H + open / 2, H + PI * 2 - open / 2, false); s.absarc(0, 0, r, H + PI * 2 - open / 2, H + open / 2, true); s.closePath(); } else { s.absarc(0, 0, R, 0, PI * 2, false); const q = new THREE.Path(); q.absarc(0, 0, r, 0, PI * 2, true); s.holes.push(q); }
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: true, bevelThickness: h * .4, bevelSize: h * .4, bevelOffset: -h * .4, bevelSegments: 3, curveSegments: 96 }); g.rotateX(-H); return new THREE.Mesh(g, mat);
}
