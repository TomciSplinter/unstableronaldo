import * as T from 'three';
import { GLTFLoader } from './lib/GLTFLoader.js';
import { RoundedBoxGeometry } from './lib/RoundedBoxGeometry.js';

const $ = id => document.getElementById(id), PI = Math.PI;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
const angd = (a, b) => { let d = (b - a) % (2 * PI); if (d > PI) d -= 2 * PI; if (d < -PI) d += 2 * PI; return d; };
const progress = v => $('fill').style.transform = `scaleX(${v})`;
const fail = m => { $('load').style.opacity = 1; $('load').hidden = false; $('msg').textContent = m; $('bar').hidden = true; };

/* ---------- renderer ---------- */
let R;
try { R = new T.WebGLRenderer({ canvas: $('c'), antialias: true, powerPreference: 'high-performance' }); }
catch (e) { fail("This world needs WebGL, and it couldn't start in this browser."); throw e; }
const phone = matchMedia('(pointer:coarse)').matches;
$('hint').textContent = phone ? 'Left side walks, right side looks. Find the door.' : 'WASD to walk, Shift to run, drag to look. Find the door.';
R.toneMapping = T.NeutralToneMapping; R.toneMappingExposure = 1.0;
R.shadowMap.enabled = true; R.shadowMap.type = T.PCFSoftShadowMap;
const S = new T.Scene(); S.background = new T.Color(0xdfe2e0);
const cam = new T.PerspectiveCamera(48, 1, .05, 40);

/* ---------- room: baked bounce light, plaster and painted concrete ---------- */
const W = 9, H = 3.5, HW = W / 2;
const TL = new T.TextureLoader();
const tex = (f, srgb, rx = 1, ry = 1) => TL.loadAsync('./' + f).then(t => {
  t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(rx, ry);
  t.anisotropy = R.capabilities.getMaxAnisotropy(); return t; });
const room = new T.Group(); S.add(room);
const reflRT = new T.WebGLRenderTarget(512, 512, { generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter, type: T.HalfFloatType, samples: 2 });
const shRT = [0, 1].map(() => new T.WebGLRenderTarget(256, 256));
const FU = { tRefl: { value: reflRT.texture }, mRefl: { value: new T.Matrix4() }, tSh: { value: shRT[0].texture }, shC: { value: new T.Vector3() } };
const SH = 1.5; // half-size of the contact shadow area, metres

/* light falls from the ceiling panels, so relief is shaded towards the ceiling centre */
function relief(m, k, extra) {
  m.customProgramCacheKey = () => extra ? 'floor' : 'wall';
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, FU);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvW=(modelMatrix*vec4(transformed,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;uniform sampler2D tRefl,tSh;uniform mat4 mRefl;uniform vec3 shC;')
      .replace('#include <opaque_fragment>', `
        vec3 Lw=normalize((viewMatrix*vec4(normalize(vec3(vW.x*.25,3.4,vW.z*.25)-vW),0.)).xyz);
        outgoingLight*=1.+${k.toFixed(2)}*(dot(normal,Lw)-dot(nonPerturbedNormal,Lw));
        ${extra || ''}
        #include <opaque_fragment>`);
  };
  return m;
}
async function buildRoom() {
  const [wc, wn, wr, wl, fc, fn, fr, fl, cl] = await Promise.all([tex('wall_c.jpg', 1, 3, 1.167), tex('wall_n.jpg', 0, 3, 1.167), tex('wall_r.jpg', 0, 3, 1.167), tex('wall_l.jpg', 1),
    tex('floor_c.jpg', 1, 2.5, 2.5), tex('floor_n.jpg', 0, 2.5, 2.5), tex('floor_r.jpg', 0, 2.5, 2.5), tex('floor_l.jpg', 1), tex('ceil_l.jpg', 1)]);
  for (const l of [wl, fl, cl]) { l.wrapS = l.wrapT = T.ClampToEdgeWrapping; l.channel = 1; }
  const plane = (w, h) => { const g = new T.PlaneGeometry(w, h); g.setAttribute('uv1', g.attributes.uv.clone()); return g; };
  const LI = PI * 1.03;
  const wallM = relief(new T.MeshStandardMaterial({ map: wc, normalMap: wn, normalScale: new T.Vector2(1, 1), roughnessMap: wr, lightMap: wl, lightMapIntensity: LI * 1.12 }), .24);
  for (let i = 0; i < 4; i++) { const g = new T.Group(); g.rotation.y = i * PI / 2; const w = new T.Mesh(plane(W, H), wallM); w.position.set(0, H / 2, -HW); w.receiveShadow = true; g.add(w); room.add(g); }
  const floorM = relief(new T.MeshStandardMaterial({ map: fc, normalMap: fn, normalScale: new T.Vector2(.7, .7), roughnessMap: fr, lightMap: fl, lightMapIntensity: LI * .93 }), .45, `
        vec2 su=(shC.xz-vW.xz)/${(SH * 2).toFixed(2)}+.5;
        float occ=0.;if(su.x>0.&&su.x<1.&&su.y>0.&&su.y<1.)occ=texture2D(tSh,su).r;
        occ=pow(occ,.72);outgoingLight*=1.-occ*vec3(.90,.89,.87);
        vec4 rc=mRefl*vec4(vW,1.);vec2 ru=rc.xy/rc.w+(normal-nonPerturbedNormal).xy*.05;
        float ct=saturate(dot(normalize(vViewPosition),nonPerturbedNormal));
        float fz=.045+.6*pow(1.-ct,4.);float lod=roughnessFactor*6.;
        vec3 rf=(texture2D(tRefl,ru,lod-1.).rgb*2.+texture2D(tRefl,ru+vec2(.004,.0),lod).rgb+texture2D(tRefl,ru-vec2(.004,.0),lod).rgb)*.25;
        outgoingLight=mix(outgoingLight,rf,fz*(1.-roughnessFactor*.55));`);
  const floor = new T.Mesh(plane(W, W), floorM); floor.rotation.x = -PI / 2; floor.receiveShadow = true; room.add(floor); room.userData.floor = floor;
  const ceil = new T.Mesh(plane(W, W), new T.MeshStandardMaterial({ color: 0xf6f7f5, lightMap: cl, lightMapIntensity: LI * 1.2 })); ceil.rotation.x = PI / 2; ceil.position.y = H; room.add(ceil);
  const panelM = new T.MeshBasicMaterial({ color: new T.Color(3.2, 3.17, 3.08) }), rim = new T.MeshBasicMaterial({ color: 0xc4c8c7 });
  for (const z of [-1.55, 1.55]) {
    const f = new T.Mesh(new T.BoxGeometry(5.9, .05, 1.6), rim); f.position.set(0, H - .025, z); room.add(f);
    const p = new T.Mesh(new T.PlaneGeometry(5.8, 1.5), panelM); p.rotation.x = PI / 2; p.position.set(0, H - .052, z); room.add(p);
  }
}

/* ---------- light on the man and the door ---------- */
const key = new T.DirectionalLight(0xfffaf3, .95); key.castShadow = true; key.shadow.mapSize.set(phone ? 1024 : 2048, phone ? 1024 : 2048);
key.shadow.radius = 9; key.shadow.blurSamples = 16; key.shadow.bias = -.0004; key.shadow.normalBias = .012; key.shadow.intensity = .62;
Object.assign(key.shadow.camera, { left: -1.6, right: 1.6, top: 1.9, bottom: -1.6, near: .5, far: 9 }); S.add(key, key.target);
function bakeEnv() {
  const rt = new T.WebGLCubeRenderTarget(256, { type: T.HalfFloatType }), cc = new T.CubeCamera(.05, 30, rt);
  cc.position.set(0, 1.35, 0); room.userData.floor.visible = true; cc.update(R, S);
  const pm = new T.PMREMGenerator(R); const env = pm.fromCubemap(rt.texture).texture; pm.dispose();
  for (const m of [paint, trim, steel, rubber]) { m.envMap = env; m.envMapIntensity = 1; } man.traverse(o => { if (o.isMesh) { o.material.envMap = env; o.material.envMapIntensity = 1.0; o.material.needsUpdate = true; } });
}

/* ---------- door ---------- */
const doorG = new T.Group(); S.add(doorG);
const DW = .95, DH = 2.12, hinge = new T.Group();
const paint = new T.MeshStandardMaterial({ color: 0xe3e6e5, roughness: .42 }), trim = new T.MeshStandardMaterial({ color: 0xd5d9d8, roughness: .5 }),
  steel = new T.MeshStandardMaterial({ color: 0xb4b7b8, roughness: .24, metalness: 1 }), rubber = new T.MeshStandardMaterial({ color: 0x55595a, roughness: .9 });
{
  const box = (p, w, h, d, m, x, y, z, r = .006) => { const o = new T.Mesh(new RoundedBoxGeometry(w, h, d, 3, r), m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; p.add(o); return o; };
  const glow = new T.Mesh(new T.PlaneGeometry(DW, DH), new T.MeshBasicMaterial({ color: new T.Color(2.2, 2.2, 2.16) })); glow.position.set(0, DH / 2, .004); doorG.add(glow);
  box(doorG, .075, DH + .075, .1, trim, -DW / 2 - .0375, (DH + .075) / 2, .045); box(doorG, .075, DH + .075, .1, trim, DW / 2 + .0375, (DH + .075) / 2, .045);
  box(doorG, DW + .15, .075, .1, trim, 0, DH + .0375, .046); box(doorG, DW, .012, .1, steel, 0, .006, .05, .004);
  hinge.position.set(-DW / 2 + .004, 0, .062); doorG.add(hinge);
  box(hinge, DW - .014, DH - .024, .042, paint, DW / 2 - .004, DH / 2 + .008, 0, .004);
  for (const y of [.25, 1.06, 1.88]) { const h = new T.Mesh(new T.CylinderGeometry(.008, .008, .1, 12), steel); h.position.set(0, y, .024); hinge.add(h); }
  const rose = new T.Mesh(new T.CylinderGeometry(.027, .027, .01, 32), steel); rose.rotation.x = PI / 2; rose.position.set(DW - .085, 1.02, .026); hinge.add(rose);
  const neck = new T.Mesh(new T.CylinderGeometry(.0095, .0095, .05, 20), steel); neck.rotation.x = PI / 2; neck.position.set(DW - .085, 1.02, .05); hinge.add(neck);
  const lever = new T.Mesh(new T.CapsuleGeometry(.0095, .105, 8, 20), steel); lever.rotation.z = PI / 2; lever.position.set(DW - .137, 1.02, .072); lever.castShadow = true; hinge.add(lever);
  const cyl = new T.Mesh(new T.CylinderGeometry(.015, .015, .008, 24), steel); cyl.rotation.x = PI / 2; cyl.position.set(DW - .085, .93, .025); hinge.add(cyl);
}
const doorPos = new T.Vector3(), doorN = new T.Vector3(); let doorOpen = false, doorA = 0, wall = 0, doorOff = 0;
function placeDoor(i, off) { wall = i; doorOff = off; const a = i * PI / 2; doorN.set(Math.sin(a), 0, Math.cos(a)); doorG.rotation.y = a; doorG.position.set(off, 0, -HW).applyAxisAngle(new T.Vector3(0, 1, 0), a); doorPos.copy(doorG.position); }

/* ---------- the man ---------- */
const man = new T.Group(); S.add(man); let mixer, act = {}, bone = {}, clipSpeed = { walk: 1.15, run: 3.7 }, stride = { walk: .74, run: 4.6 }, idleT = 0, hipW = 0, eyeQ = new T.Quaternion();
const up = new T.Vector3(0, 1, 0), v1 = new T.Vector3(), v2 = new T.Vector3(), v3 = new T.Vector3(), q1 = new T.Quaternion(), q2 = new T.Quaternion(), q3 = new T.Quaternion(), ID = new T.Quaternion();
function turnWorld(b, q) { b.getWorldQuaternion(q2).premultiply(q); b.parent.getWorldQuaternion(q3).invert(); b.quaternion.copy(q3.multiply(q2)); b.updateMatrixWorld(true); }
function aim(b, child, dir, w) { b.getWorldPosition(v1); child.getWorldPosition(v2).sub(v1).normalize(); q1.setFromUnitVectors(v2, dir); q1.slerp(ID, 1 - w); turnWorld(b, q1); }
function reach(A, F, Hd, target, pole, w) {
  A.getWorldPosition(v1); const a = v1.clone(), e = F.getWorldPosition(new T.Vector3()), h = Hd.getWorldPosition(new T.Vector3());
  const l1 = a.distanceTo(e), l2 = e.distanceTo(h), to = target.clone().sub(a), d = clamp(to.length(), .12, l1 + l2 - .004); to.normalize();
  const c = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1), side = pole.clone().addScaledVector(to, -pole.dot(to)).normalize();
  const elbow = a.clone().addScaledVector(to, l1 * c).addScaledVector(side, l1 * Math.sqrt(1 - c * c));
  aim(A, F, elbow.clone().sub(a).normalize(), w); F.getWorldPosition(v3); const hand = a.addScaledVector(to, d); aim(F, Hd, hand.sub(v3).normalize(), w);
}

/* the scan's own texture is 2K for the whole body, so a full-resolution face and hair photo is projected from the front in bind space */
function skinMaterial(m, face) {
  m.metalness = 0; m.metalnessMap = null; m.roughness = 1; m.normalScale.set(.8, .8);
  m.onBeforeCompile = s => {
    s.uniforms.tFace = { value: face };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vB,vBN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvB=position*.9+vec3(0.,.9,0.);vBN=normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vB,vBN;uniform sampler2D tFace;float hairK=0.,faceK=0.,clothK=0.;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 bo=vec3(vB.x/.94795-.00097,vB.y/.94795-.95051-.80021,vB.z/.94795)/.334194;
        {vec3 c1=diffuseColor.rgb;float mx=max(c1.r,max(c1.g,c1.b)),st=(mx-min(c1.r,min(c1.g,c1.b)))/max(mx,.001);
          float sk=smoothstep(.28,.45,st)*step(c1.b,c1.r)*(1.-smoothstep(-.5,-.42,bo.y));diffuseColor.rgb=mix(c1,mix(vec3(dot(c1,vec3(.33))),pow(c1,vec3(.76,.77,.78)),.88)*vec3(1.12,1.10,1.10),sk);
          clothK=(1.-smoothstep(.10,.22,st))*smoothstep(.35,.6,mx);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(dot(diffuseColor.rgb,vec3(.333)))*vec3(.86,.86,.85),clothK);}
        if(bo.y>-.62){
          vec3 bn=normalize(vBN),c0=diffuseColor.rgb;float l0=dot(c0,vec3(.3,.59,.11)),hi=max(c0.r,max(c0.g,c0.b)),lo=min(c0.r,min(c0.g,c0.b));
          float head=smoothstep(-.12,.02,bo.y);
          hairK=head*max(1.-smoothstep(.035,.09,l0),(1.-smoothstep(.12,.28,(hi-lo)/max(hi,.001)))*step(l0,.75)*step(-.1,bo.y));
          hairK=max(hairK,smoothstep(-.02,.06,bo.y-max(0.,bo.z+.12)*3.));
          vec2 fu=bo.xy+.5;vec3 ph=texture2D(tFace,fu).rgb;
          faceK=smoothstep(.12,.5,bn.z)*smoothstep(-.485,-.455,bo.y)*(1.-smoothstep(.27,.33,abs(bo.x)));
          vec2 su=vec2(.5+(abs(bn.x)>abs(bn.y)?bo.z*.75:bo.x*.7),.62+clamp(bo.y,-.1,.42)*.42+(abs(bn.y)>.7?bo.z*.25:0.));
          vec3 strand=textureLod(tFace,su,1.).rgb;hairK=max(hairK,smoothstep(.0,.05,bo.y-.02)*(1.-smoothstep(-.14,-.06,bo.z)));
          c0=mix(c0,min(strand,vec3(.12)),hairK);
          diffuseColor.rgb=mix(c0,ph,faceK);
          float lp=dot(ph,vec3(.3,.59,.11));hairK=mix(hairK,head*(1.-smoothstep(.03,.10,lp))*step(0.02,bo.y),faceK);
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(clamp(roughnessFactor,.52,1.),.74,max(hairK,0.));roughnessFactor=mix(roughnessFactor,.56,faceK*(1.-hairK));roughnessFactor=mix(roughnessFactor,.95,clothK);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal=normalize(mix(normal,nonPerturbedNormal,max(faceK*.75,hairK*.85)));normal=normalize(nonPerturbedNormal+(normal-nonPerturbedNormal)*(1.+clothK*.45));');
  };
}

/* ---------- floor passes: mirror and contact shadow ---------- */
const rc = new T.PerspectiveCamera(), rm = new T.Matrix4().set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1);
const under = new T.OrthographicCamera(-SH, SH, SH, -SH, 0, 1.1);
const depthM = new T.ShaderMaterial({ side: T.DoubleSide,
  vertexShader: '#include <common>\n#include <skinning_pars_vertex>\nvarying float y;void main(){\n#include <skinbase_vertex>\n#include <begin_vertex>\n#include <skinning_vertex>\nvec4 w=modelMatrix*vec4(transformed,1.);y=w.y;gl_Position=projectionMatrix*viewMatrix*w;}',
  fragmentShader: 'varying float y;void main(){gl_FragColor=vec4(vec3(exp(-max(y,0.)*3.4)),1.);}' });
const blurM = new T.ShaderMaterial({ uniforms: { t: { value: null }, d: { value: new T.Vector2() } }, depthTest: false, vertexShader: 'varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}',
  fragmentShader: 'varying vec2 u;uniform sampler2D t;uniform vec2 d;void main(){float s=0.,w=0.;for(int i=-8;i<=8;i++){float k=exp(-float(i*i)/28.);s+=texture2D(t,u+d*float(i)).r*k;w+=k;}gl_FragColor=vec4(vec3(s/w),1.);}' });
const quadS = new T.Scene(), quadC = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1); { const q = new T.Mesh(new T.PlaneGeometry(2, 2), blurM); q.frustumCulled = false; quadS.add(q); }
const black = new T.Color(0);
function floorPasses() {
  const floor = room.userData.floor, bg = S.background, sh = R.shadowMap.autoUpdate, tm = R.toneMapping; R.toneMapping = T.NoToneMapping;
  /* contact shadow, seen from below */
  room.visible = doorG.visible = false; S.background = black; S.overrideMaterial = depthM; R.shadowMap.autoUpdate = false;
  under.position.set(man.position.x, 0, man.position.z); under.up.set(0, 0, -1); under.lookAt(man.position.x, 1, man.position.z); FU.shC.value.copy(under.position);
  R.setRenderTarget(shRT[0]); R.clear(); R.render(S, under); S.overrideMaterial = null;
  for (const [k, w] of [[1.1, 1], [2.4, 1]]) { blurM.uniforms.t.value = shRT[0].texture; blurM.uniforms.d.value.set(k / 256, 0); R.setRenderTarget(shRT[1]); R.render(quadS, quadC); blurM.uniforms.t.value = shRT[1].texture; blurM.uniforms.d.value.set(0, k / 256); R.setRenderTarget(shRT[0]); R.render(quadS, quadC); }
  room.visible = doorG.visible = true; S.background = bg;
  /* mirror */
  rc.position.set(cam.position.x, -cam.position.y, cam.position.z); cam.getWorldDirection(v1); v2.copy(rc.position).add(v1.set(v1.x, -v1.y, v1.z));
  rc.up.set(0, -1, 0); rc.lookAt(v2); rc.updateMatrixWorld(); rc.projectionMatrix.copy(cam.projectionMatrix); rc.projectionMatrixInverse.copy(cam.projectionMatrixInverse);
  FU.mRefl.value.copy(rm).multiply(rc.projectionMatrix).multiply(rc.matrixWorldInverse.copy(rc.matrixWorld).invert());
  floor.visible = false; R.shadowMap.autoUpdate = sh; R.setRenderTarget(reflRT); R.clear(); R.render(S, rc); floor.visible = true;
  R.setRenderTarget(null); R.toneMapping = tm; R.shadowMap.autoUpdate = false; R.render(S, cam); R.shadowMap.autoUpdate = true;
}

/* ---------- size, with resolution that adapts to the device ---------- */
let dpr = Math.min(devicePixelRatio || 1, phone ? 2 : 2);
function size() { const w = innerWidth, h = innerHeight; R.setPixelRatio(dpr); R.setSize(w, h, false); cam.aspect = w / h; cam.fov = w < h ? 58 : 46; cam.updateProjectionMatrix(); const k = Math.min(1, 720 / Math.max(w, h)) * Math.min(dpr, 1.25); reflRT.setSize(Math.max(64, w * k | 0), Math.max(64, h * k | 0)); }
addEventListener('resize', size);

/* ---------- input ---------- */
const keys = {}; let yaw = 0, pitch = .06, jx = 0, jy = 0, movePid = null, lookPid = null, ox = 0, oy = 0, lx = 0, ly = 0;
const stick = $('stick'), knob = $('knob'), cv = $('c');
addEventListener('keydown', e => { if (e.metaKey || e.ctrlKey || e.altKey) return; keys[e.code] = 1; if (e.code === 'Space' && e.target.tagName !== 'BUTTON') { jump(); e.preventDefault(); } if (e.repeat) return; if (e.code === 'KeyE') useDoor(); if (e.code === 'KeyF') point(); if (e.code.startsWith('Arrow')) e.preventDefault(); });
addEventListener('keyup', e => keys[e.code] = 0); addEventListener('blur', () => { for (const k in keys) keys[k] = 0; });
cv.addEventListener('pointerdown', e => { try { cv.setPointerCapture(e.pointerId); } catch (_) {}
  if (e.pointerType !== 'mouse' && e.clientX < innerWidth * .5 && movePid === null) { movePid = e.pointerId; ox = e.clientX; oy = e.clientY; stick.style.left = ox - 56 + 'px'; stick.style.top = oy - 56 + 'px'; stick.style.bottom = 'auto'; }
  else if (lookPid === null) { lookPid = e.pointerId; lx = e.clientX; ly = e.clientY; } });
cv.addEventListener('pointermove', e => {
  if (e.pointerId === movePid) { let x = e.clientX - ox, y = e.clientY - oy; const l = Math.hypot(x, y), k = l > 48 ? 48 / l : 1; x *= k; y *= k; jx = x / 48; jy = y / 48; knob.style.transform = `translate(${x}px,${y}px)`; }
  else if (e.pointerId === lookPid) { yaw -= (e.clientX - lx) * .006; pitch = clamp(pitch + (e.clientY - ly) * .004, -.22, .7); lx = e.clientX; ly = e.clientY; } });
const end = e => { if (e.pointerId === movePid) { movePid = null; jx = jy = 0; knob.style.transform = ''; stick.style.left = stick.style.top = stick.style.bottom = ''; } if (e.pointerId === lookPid) lookPid = null; };
cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
let zoomK = 1; addEventListener('wheel', e => zoomK = clamp(zoomK + e.deltaY * .001, .38, 1.35), { passive: true });

/* ---------- play ---------- */
const TW = [-1.0, -.45];
const P = new T.Vector3(0, 0, .9); let face = 0 , air = 0, spd = 0, pointT = 0, pointW = 0, touchW = 0, runW = 0, moveW = 0, jumpW = 0, headY = 0, headP = 0, roomN = 1, moved = 0, busy = false, snap = true;
function jump() { if (air <= 0 && !busy && mixer) { air = .001; pointT = 0; act.jump.reset().play(); act.jump.time = .1; act.jump.timeScale = 1.15; } }
function point() { pointT = 2.8; }
function useDoor() { if (P.distanceTo(doorPos) < 2.4 && !busy) doorOpen = !doorOpen; }
$('jump').onclick = jump; $('point').onclick = point; $('door').onclick = useDoor;
function next() { busy = true; $('fade').style.opacity = 1; setTimeout(() => { roomN++; $('room').textContent = 'Room ' + roomN; doorOpen = false; doorA = 0; placeDoor((wall + 1 + Math.floor(Math.random() * 3)) % 4, (Math.random() - .5) * 4.5);
  P.set(0, 0, 0); face = Math.atan2(-doorN.x, -doorN.z) + (Math.random() < .5 ? 1 : -1) * 2; yaw = face + PI; pitch = .06; snap = true; $('hint').textContent = roomN === 2 ? 'Same room. The door has moved.' : ''; $('hint').style.opacity = .75; moved = 0; $('fade').style.opacity = 0; busy = false; }, 480); }
const camP = new T.Vector3(), look = new T.Vector3(), tmp = new T.Vector3(), dir = new T.Vector3(), touchAt = new T.Vector3();

function step(dt, t) {
  const ix = jx + (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0), iz = jy + (keys.KeyS || keys.ArrowDown ? 1 : 0) - (keys.KeyW || keys.ArrowUp ? 1 : 0);
  let m = Math.min(1, Math.hypot(ix, iz)); if (m < .12 || busy) m = 0;
  const run = keys.ShiftLeft || keys.ShiftRight || (movePid !== null && m > .96), want = m * (run ? clipSpeed.run : clipSpeed.walk);
  spd += (want - spd) * ease(7, dt); if (spd < .01) spd = 0;
  if (m) { face += angd(face, Math.atan2(ix, iz) + yaw) * ease(9, dt); pointT = 0; moved += dt; if (moved > 3) $('hint').style.opacity = 0; }
  if (pointT > 0) { pointT -= dt; face += angd(face, Math.atan2(doorPos.x - P.x, doorPos.z - P.z)) * ease(5, dt); }
  const bx = P.x, bz = P.z; P.x += Math.sin(face) * spd * dt; P.z += Math.cos(face) * spd * dt;
  tmp.subVectors(P, doorPos); const out = tmp.dot(doorN), side = Math.abs(tmp.x * doorN.z - tmp.z * doorN.x), inDoor = doorA > .8 && side < .36;
  if (inDoor && out < .34 && m && !busy) next();
  const lim = HW - (inDoor ? .12 : .4); P.x = clamp(P.x, -lim, lim); P.z = clamp(P.z, -lim, lim);
  const real = dt > 0 ? Math.hypot(P.x - bx, P.z - bz) / dt : 0; // feet follow ground actually covered
  if (air > 0) { air += dt; if (air > 1.22) air = 0; }
  doorA += ((doorOpen ? 1 : 0) - doorA) * ease(4, dt); hinge.rotation.y = -doorA * 1.75;
  const near = P.distanceTo(doorPos) < 2.4 && !busy; $('door').hidden = !near; if (near) $('door').textContent = doorOpen ? 'Close door' : 'Open door';
  man.position.copy(P); man.rotation.y = face;

  /* body */
  const g = Math.min(spd, real + .05);
  moveW += (clamp(g / (clipSpeed.walk * .75), 0, 1) - moveW) * ease(9, dt); runW += (clamp((g - clipSpeed.walk) / (clipSpeed.run - clipSpeed.walk), 0, 1) - runW) * ease(8, dt); jumpW += ((air > 0 ? 1 : 0) - jumpW) * ease(air > 0 ? 14 : 8, dt);
  const jw = act.jump ? jumpW : 0; act.idle.setEffectiveWeight((1 - moveW) * (1 - jw)); act.walk.setEffectiveWeight(moveW * (1 - runW) * (1 - jw)); act.run.setEffectiveWeight(moveW * runW * (1 - jw)); if (act.jump) act.jump.setEffectiveWeight(jw);
  act.walk.timeScale = g / stride.walk; act.run.timeScale = g / stride.run;
  for (const n in bone) if (bone[n].userData.q) bone[n].quaternion.copy(bone[n].userData.q); // undo last frame's adjustments
  mixer.update(dt); for (const n in bone) (bone[n].userData.q ||= new T.Quaternion()).copy(bone[n].quaternion); man.updateMatrixWorld(true);

  /* standing: breathe, shift weight, let the arms hang, then settle hands on hips as in the video */
  const still = (1 - moveW) * (1 - jumpW); idleT = m || air > 0 || pointT > 0 ? 0 : idleT + dt; hipW += ((idleT > 1.1 ? 1 : 0) - hipW) * ease(3.2, dt);
  if (still > .01) {
    const sway = Math.sin(t * .6), br = Math.sin(t * 1.6), fw = new T.Vector3(Math.sin(face), 0, Math.cos(face)), rt = new T.Vector3(-fw.z, 0, fw.x);
    turnWorld(bone.Spine02, q1.setFromAxisAngle(fw, sway * .012 * still)); turnWorld(bone.Spine, q1.setFromAxisAngle(rt, -.012 * br * still));
    for (const [n, s] of [['Right', 1], ['Left', -1]]) { const A = bone[n + 'Arm'], F = bone[n + 'ForeArm'], Hd = bone[n + 'Hand'];
      aim(A, F, dir.set(0, -1, 0).addScaledVector(rt, .17 * s).addScaledVector(fw, .02).normalize().clone(), still); aim(F, Hd, dir.set(0, -1, 0).addScaledVector(rt, .06 * s).addScaledVector(fw, .16 + .01 * br).normalize().clone(), still);
      const hw = hipW * still * (1 - touchW * (s > 0 ? 1 : 0)); if (hw > .01) { const hip = bone.Hips.getWorldPosition(new T.Vector3()).addScaledVector(rt, .205 * s).addScaledVector(fw, .035); hip.y += .075;
        reach(A, F, Hd, hip, rt.clone().multiplyScalar(s).addScaledVector(fw, -.42), hw); aim(Hd, bone[n + 'Hand_End'], dir.copy(fw).multiplyScalar(.75).addScaledVector(rt, -.42 * s).add(v3.set(0, -.5, 0)).normalize().clone(), hw); } }
  }
  /* the scan was posed palms-forward, so roll forearms and hands inwards */
  for (const [n, s] of [['Right', 1], ['Left', -1]]) { const k = 1 - hipW * still * .15 - (s > 0 ? touchW : 0); bone[n + 'ForeArm'].rotateY(s * TW[0] * k); bone[n + 'Hand'].rotateY(s * TW[1] * k); bone[n + 'ForeArm'].updateMatrixWorld(true); }

  /* arm: point at the door, or rest a hand on the wall in front */
  const fx = Math.sin(face), fz = Math.cos(face), wx = fx > 0 ? (HW - P.x) / fx : fx < 0 ? (-HW - P.x) / fx : 99, wz = fz > 0 ? (HW - P.z) / fz : fz < 0 ? (-HW - P.z) / fz : 99, dw = Math.min(wx, wz);
  pointW += ((pointT > 0 && air <= 0 ? 1 : 0) - pointW) * ease(6, dt);
  const touching = dw < .62 && !inDoor && pointT <= 0 && g < .5 && air <= 0; touchW += ((touching ? 1 : 0) - touchW) * ease(6, dt);
  if (pointW > .01) { bone.RightArm.getWorldPosition(v3); dir.set(doorPos.x, 1.35, doorPos.z).sub(v3).normalize(); const dd = dir.clone(); dd.y -= .1; aim(bone.RightArm, bone.RightForeArm, dd.normalize(), pointW); aim(bone.RightForeArm, bone.RightHand, dir, pointW); }
  else if (touchW > .01) { const n = wx < wz ? v1.set(-Math.sign(fx), 0, 0).clone() : new T.Vector3(0, 0, -Math.sign(fz)); touchAt.set(P.x - fz * .2, P.y + 1.38, P.z + fx * .2); if (wx < wz) touchAt.x = Math.sign(fx) * (HW - .06); else touchAt.z = Math.sign(fz) * (HW - .06);
    touchAt.y -= .06; reach(bone.RightArm, bone.RightForeArm, bone.RightHand, touchAt, new T.Vector3(-fz * .5, -1, fx * .5), touchW);
    if (bone.handTip) aim(bone.RightHand, bone.handTip, v3.set(0, 1, 0).addScaledVector(n, -.05).normalize().clone(), touchW); }

  /* camera */
  const dist = (innerWidth < innerHeight ? 2.75 : 2.7) * zoomK, cy = 1.12 + (1 - Math.min(zoomK, 1)) * .75; look.set(P.x, cy + P.y * .4, P.z);
  tmp.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)); let cd = dist; const b = HW - .18;
  for (const ax of ['x', 'z']) { if (tmp[ax] > 0) cd = Math.min(cd, (b - look[ax]) / tmp[ax]); else if (tmp[ax] < 0) cd = Math.min(cd, (-b - look[ax]) / tmp[ax]); }
  if (tmp.y > 0) cd = Math.min(cd, (H - .25 - look.y) / tmp.y); else if (tmp.y < 0) cd = Math.min(cd, (.14 - look.y) / tmp.y);
  tmp.multiplyScalar(cd).add(look); if (cd < 1) tmp.y = Math.min(H - .3, tmp.y + (1 - cd) * .7); camP.lerp(tmp, snap ? 1 : ease(11, dt)); snap = false; cam.position.copy(camP); cam.lookAt(look); man.visible = camP.distanceTo(look) > .45;

  /* head follows the camera, or the door while pointing */
  tmp.copy(pointT > 0 ? doorPos : cam.position); if (pointT > 0) tmp.y = 1.5;
  let hy = angd(face, Math.atan2(tmp.x - P.x, tmp.z - P.z)), hp = Math.atan2(tmp.y - P.y - 1.62, Math.hypot(tmp.x - P.x, tmp.z - P.z)); if (Math.abs(hy) > 1.9 || runW > .4) { hy = 0; hp = 0; }
  headY += (clamp(hy, -.95, .95) - headY) * ease(4, dt); headP += (clamp(hp, -.32, .28) - headP) * ease(4, dt);
  { bone.Head.getWorldPosition(v1); bone.headfront.getWorldPosition(v2).sub(v1); const cy2 = Math.atan2(v2.x, v2.z), dy = angd(cy2, face + headY), keep = 1 - runW * .5 - jumpW * .4;
    for (const [bn, k] of [[bone.neck, .4], [bone.Head, .6]]) turnWorld(bn, q1.setFromAxisAngle(up, dy * k * keep));
    v3.set(Math.cos(face + headY), 0, -Math.sin(face + headY)); for (const [bn, k] of [[bone.neck, .35], [bone.Head, .65]]) turnWorld(bn, q1.setFromAxisAngle(v3, -headP * k * keep)); }
  key.target.position.set(P.x, .85, P.z); key.position.set(P.x + .9, 5.2, P.z + 1.3);
}

let last = 0, slow = 0, n = 0, acc = 0;
function frame(now) { requestAnimationFrame(frame); const raw = (now - last) / 1000, dt = Math.min(.05, raw); last = now; step(dt, now / 1000); floorPasses();
  if (raw < .5 && !window.__still) { acc += raw; if (++n === 45) { if (acc / n > 1 / 38 && dpr > 1) { dpr = Math.max(1, dpr - .25); size(); } n = 0; acc = 0; } } }

async function boot(saved) {
  try {
    placeDoor(0, 1.9); await buildRoom(); progress(.15); $('msg').textContent = 'Loading him';
    const [face, mc, mn, mr] = await Promise.all([tex('face.jpg', 1), tex('man_c.jpg', 1), tex('man_n.jpg', 0), tex('man_r.jpg', 0)]); for (const x of [mc, mn, mr]) x.flipY = false; face.wrapS = face.wrapT = T.MirroredRepeatWrapping;
    const gl = new GLTFLoader();
    const G = await new Promise((ok, no) => gl.load('./man.glb', ok, e => progress(.15 + .75 * (e.total ? e.loaded / e.total : .5)), no));
    G.scene.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.frustumCulled = false; G.scene.updateMatrixWorld(true); const m = o.material; m.map = mc; m.normalMap = mn; m.roughnessMap = mr; m.side = T.DoubleSide; m.shadowSide = T.FrontSide; skinMaterial(m, face); }
      if (o.isBone) bone[o.name.replace(/^mixamorig:?/, '')] = o; });
    man.add(G.scene); mixer = new T.AnimationMixer(G.scene);
    const tr = []; for (const n in bone) { const b = bone[n]; tr.push(new T.QuaternionKeyframeTrack(b.name + '.quaternion', [0, 1], [...b.quaternion.toArray(), ...b.quaternion.toArray()])); }
    tr.push(new T.VectorKeyframeTrack('Hips.position', [0, 1], [...bone.Hips.position.toArray(), ...bone.Hips.position.toArray()]));
    const clips = G.animations.filter(c => c.name !== 'idle').concat(new T.AnimationClip('idle', 1, tr));
    for (const c of clips) { act[c.name] = mixer.clipAction(c); act[c.name].play().setEffectiveWeight(c.name === 'idle' ? 1 : 0); }
    if (act.jump) { act.jump.setLoop(T.LoopOnce); act.jump.clampWhenFinished = true; }
    man.visible = false; size(); bakeEnv(); man.visible = true;
    if (saved && saved.room) { roomN = saved.room; $('room').textContent = 'Room ' + roomN; placeDoor(saved.wall, saved.off); P.set(saved.x, 0, saved.z); yaw = saved.yaw; }
    last = performance.now(); progress(1); requestAnimationFrame(frame); setTimeout(() => { $('load').style.opacity = 0; $('load').style.pointerEvents = 'none'; }, 250);
  } catch (e) { console.error(e); fail("The 3D files didn't load. Check your connection and reload the page."); }
}
const hot = window.claude?.hot; hot?.snapshot?.(() => ({ room: roomN, wall, off: doorOff, x: P.x, z: P.z, yaw }));
hot?.ready ? hot.ready(boot) : boot(hot?.data);
