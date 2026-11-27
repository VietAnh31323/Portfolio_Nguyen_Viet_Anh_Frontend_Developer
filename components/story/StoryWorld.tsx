'use client';

/**
 * StoryWorld — one fixed, full-screen WebGL scene that turns page scroll into
 * a camera flight through 3D space. Every page section is a "station" in the
 * world with its own landmark; scrolling flies the camera from one station to
 * the next along a curved spline, with warp streaks, FOV kick and banking.
 *
 *   00 Intro       → morphing energy core
 *   01 About       → DNA helix ("who I am")
 *   02 Experience  → time tunnel the camera flies through
 *   03 Projects    → orbiting carousel of floating UI screens
 *   04 Skills      → neural constellation
 *   05 Education   → gyroscope rings around a crystal
 *   06 Contact     → spiral galaxy + portal (the destination)
 */

import { useEffect, useRef } from 'react';
import * as THREE from 'three';

export const STORY_SECTIONS = [
  'top',
  'about',
  'experience',
  'projects',
  'skills',
  'education',
  'contact',
] as const;
export type StorySection = (typeof STORY_SECTIONS)[number];
/** window CustomEvent<number> carrying the camera progress (0 … N-1). */
export const STORY_EVENT = 'story:progress';

const PAL = {
  dark: {
    a: '#818cf8',
    b: '#22d3ee',
    c: '#a78bfa',
    d: '#f472b6',
    e: '#e0e7ff',
    bg: '#0a0a0f',
  },
  light: {
    a: '#4f46e5',
    b: '#0891b2',
    c: '#7c3aed',
    d: '#db2777',
    e: '#475569',
    bg: '#f7f8fb',
  },
} as const;
type Key = 'a' | 'b' | 'c' | 'd' | 'e';

const CORE_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uEnergy;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vDisp;
  float wave(vec3 p, float t) {
    float w1 = sin(p.x * 2.4 + t * 1.4) * cos(p.y * 2.4 - t * 1.1) * sin(p.z * 2.4 + t * 0.9);
    float w2 = sin(p.x * 4.8 - t * 2.0) * sin(p.z * 4.5 + t * 1.6) * 0.35;
    return w1 + w2;
  }
  void main() {
    float d = wave(position, uTime) * (0.14 + uEnergy * 0.22);
    vDisp = d;
    vec4 mv = modelViewMatrix * vec4(position + normal * d, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`;

const CORE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uA;
  uniform vec3 uB;
  uniform vec3 uC;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vDisp;
  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vView);
    float fres = pow(1.0 - max(dot(n, v), 0.0), 2.4);
    vec3 col = mix(uA, uB, clamp(vDisp * 4.2 + 0.5, 0.0, 1.0));
    col = mix(col, uC, (0.5 + 0.5 * sin(uTime * 0.7 + n.y * 2.2)) * 0.45);
    vec3 l = normalize(vec3(2.0, 3.0, 4.0));
    float spec = pow(max(dot(n, normalize(l + v)), 0.0), 28.0);
    col = col * (0.45 + 0.55 * max(dot(n, l), 0.0));
    col += mix(uB, vec3(1.0), 0.35) * fres * 1.3 + vec3(0.9, 0.95, 1.0) * spec * 0.6;
    gl_FragColor = vec4(col, clamp(0.75 + fres * 0.25, 0.0, 1.0));
  }
`;

const STREAK_VERT = /* glsl */ `
  uniform float uStretch;
  attribute float aEnd;
  varying float vFade;
  void main() {
    vec3 p = position;
    p.z += aEnd * uStretch;
    vFade = 1.0 - aEnd;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const STREAK_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vFade;
  void main() {
    gl_FragColor = vec4(uColor, uOpacity * vFade);
  }
`;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => x * x * (3 - 2 * x);

function makeDotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.8)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export default function StoryWorld() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isMobile = window.innerWidth < 768;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: !isMobile,
        powerPreference: 'high-performance',
      });
    } catch {
      return; // No WebGL — the page still works without the 3D world.
    }
    const maxPR = isMobile ? 1.5 : 2;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPR));
    renderer.setSize(window.innerWidth, window.innerHeight, false);

    const scene = new THREE.Scene();
    const fog = new THREE.FogExp2(PAL.dark.bg, 0.011);
    scene.fog = fog;
    const BASE_FOV = 50;
    const camera = new THREE.PerspectiveCamera(
      BASE_FOV,
      window.innerWidth / window.innerHeight,
      0.1,
      400
    );

    // ---------- resource + theme helpers ----------
    const disposables: { dispose: () => void }[] = [];
    const track = <T extends { dispose: () => void }>(x: T): T => {
      disposables.push(x);
      return x;
    };
    const dot = track(makeDotTexture());

    let light = document.documentElement.classList.contains('light');
    type ThemedMat = THREE.Material & { color: THREE.Color };
    const themed: { mat: ThemedMat; key: Key; dOp: number; lOp: number }[] = [];
    const reg = <T extends ThemedMat>(mat: T, key: Key, dOp: number, lOp = dOp * 0.75): T => {
      mat.transparent = true;
      mat.depthWrite = false;
      themed.push({ mat, key, dOp, lOp });
      return track(mat);
    };
    const basic = (key: Key, dOp: number, lOp?: number) =>
      reg(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), key, dOp, lOp);
    const lineMat = (key: Key, dOp: number, lOp?: number) =>
      reg(new THREE.LineBasicMaterial(), key, dOp, lOp);
    const pointsMat = (key: Key, size: number, dOp: number, lOp?: number) =>
      reg(new THREE.PointsMaterial({ size, map: dot, sizeAttenuation: true }), key, dOp, lOp);
    const spriteMat = (key: Key, dOp: number, lOp?: number) => {
      const m = reg(new THREE.SpriteMaterial({ map: dot }), key, dOp, lOp);
      m.fog = false;
      return m;
    };
    const extraTheme: (() => void)[] = [];

    // ---------- stations & camera path ----------
    const N = STORY_SECTIONS.length;
    const GAP = 70;
    const SX = [0, -8, 6, -6, 8, -5, 0];
    const SY = [0, 4, -3, 5, -4, 3, 0];
    const base = SX.map((x, i) => new THREE.Vector3(x, SY[i], -i * GAP));
    const camDist = (i: number) => (i === 0 ? 11 : 18);

    const camPts: THREE.Vector3[] = [];
    const lookPts: THREE.Vector3[] = [];
    for (let i = 0; i < N; i++) {
      const c = base[i].clone().add(new THREE.Vector3(0, 0, camDist(i)));
      camPts.push(c);
      lookPts.push(base[i].clone());
      if (i < N - 1) {
        // A swooping midpoint between stations: the camera arcs sideways and
        // looks ahead down the path while travelling.
        const next = base[i + 1].clone().add(new THREE.Vector3(0, 0, camDist(i + 1)));
        const dir = i % 2 === 0 ? 1 : -1;
        const mid = c.clone().lerp(next, 0.5).add(new THREE.Vector3(dir * 7, -dir * 3, 0));
        camPts.push(mid);
        lookPts.push(mid.clone().add(new THREE.Vector3(-dir * 4, dir * 1.5, -30)));
      }
    }
    // getPoint(u) is uniform per control point, so station i sits at u = i/(N-1).
    const camCurve = new THREE.CatmullRomCurve3(camPts, false, 'centripetal');
    const lookCurve = new THREE.CatmullRomCurve3(lookPts, false, 'centripetal');

    type Landmark = {
      obj: THREE.Object3D;
      station: number;
      range: number;
      scaleIn: boolean;
      baseScale: number;
    };
    const landmarks: Landmark[] = [];
    const addLandmark = (obj: THREE.Object3D, station: number, range = 1.6, scaleIn = true, baseScale = 1) => {
      scene.add(obj);
      landmarks.push({ obj, station, range, scaleIn, baseScale });
    };

    // ---------- 00 Intro: energy core ----------
    const core = new THREE.Group();
    const coreGeo = track(new THREE.IcosahedronGeometry(1.42, isMobile ? 4 : 6));
    const coreMat = track(
      new THREE.ShaderMaterial({
        vertexShader: CORE_VERT,
        fragmentShader: CORE_FRAG,
        transparent: true,
        uniforms: {
          uTime: { value: 0 },
          uEnergy: { value: 0 },
          uA: { value: new THREE.Color() },
          uB: { value: new THREE.Color() },
          uC: { value: new THREE.Color() },
        },
      })
    );
    core.add(new THREE.Mesh(coreGeo, coreMat));
    extraTheme.push(() => {
      const p = light ? PAL.light : PAL.dark;
      coreMat.uniforms.uA.value.set(light ? p.a : '#6366f1');
      coreMat.uniforms.uB.value.set(p.b);
      coreMat.uniforms.uC.value.set(light ? p.c : '#a855f7');
    });
    const shellGeo = track(new THREE.IcosahedronGeometry(1.9, 2));
    const shellEdges = track(new THREE.EdgesGeometry(shellGeo));
    const shell = new THREE.LineSegments(shellEdges, lineMat('a', 0.35, 0.3));
    core.add(shell);
    const satGeo = track(new THREE.SphereGeometry(0.075, 12, 12));
    const coreOrbits: { g: THREE.Group; speed: number }[] = [];
    (
      [
        [2.35, 1.05, 0.35, 0.65, 'a'],
        [2.65, -0.75, 0.9, -0.5, 'b'],
        [2.95, 0.4, -1.1, 0.38, 'c'],
      ] as const
    ).forEach(([r, tx, tz, speed, key]) => {
      const g = new THREE.Group();
      g.rotation.set(tx, 0, tz);
      g.add(new THREE.Mesh(track(new THREE.TorusGeometry(r, 0.012, 8, 100)), basic(key, 0.45, 0.4)));
      const sat = new THREE.Mesh(satGeo, basic(key, 1, 1));
      sat.position.x = r;
      g.add(sat);
      core.add(g);
      coreOrbits.push({ g, speed });
    });
    {
      const n = 160;
      const pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const r = 2.1 + Math.random() * 1.9;
        const th = Math.random() * Math.PI * 2;
        const ph = Math.acos(2 * Math.random() - 1);
        pos.set([r * Math.sin(ph) * Math.cos(th), r * Math.sin(ph) * Math.sin(th), r * Math.cos(ph)], i * 3);
      }
      const g = track(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      core.add(new THREE.Points(g, pointsMat('b', 0.12, 0.9, 0.8)));
    }
    addLandmark(core, 0, 1.4);

    // ---------- 01 About: DNA helix ----------
    const helix = new THREE.Group();
    {
      const sphere = track(new THREE.SphereGeometry(0.17, 12, 12));
      const COUNT = 70;
      const H = 18;
      const R = 2.6;
      const sA = track(new THREE.InstancedMesh(sphere, basic('a', 0.95, 0.9), COUNT));
      const sB = track(new THREE.InstancedMesh(sphere, basic('b', 0.95, 0.9), COUNT));
      const m = new THREE.Matrix4();
      const rungs: number[] = [];
      for (let i = 0; i < COUNT; i++) {
        const t = i / (COUNT - 1);
        const y = (t - 0.5) * H;
        const ang = t * Math.PI * 6;
        const ax = Math.cos(ang) * R;
        const az = Math.sin(ang) * R;
        sA.setMatrixAt(i, m.makeTranslation(ax, y, az));
        sB.setMatrixAt(i, m.makeTranslation(-ax, y, -az));
        if (i % 2 === 0) rungs.push(ax, y, az, -ax, y, -az);
      }
      const rg = track(new THREE.BufferGeometry());
      rg.setAttribute('position', new THREE.Float32BufferAttribute(rungs, 3));
      helix.add(sA, sB, new THREE.LineSegments(rg, lineMat('e', 0.25, 0.3)));
      helix.rotation.z = 0.35;
    }
    const helixHolder = new THREE.Group();
    helixHolder.add(helix);
    addLandmark(helixHolder, 1);

    // ---------- 02 Experience: time tunnel around the camera path ----------
    const tunnel = new THREE.Group();
    const tunnelSpin: { mesh: THREE.Mesh; speed: number }[] = [];
    {
      const geos = [
        track(new THREE.TorusGeometry(8, 0.035, 6, 120)),
        track(new THREE.TorusGeometry(9.5, 0.025, 6, 120, Math.PI * 1.3)),
        track(new THREE.TorusGeometry(7, 0.05, 6, 120, Math.PI * 0.6)),
      ];
      const mats = [basic('a', 0.7, 0.5), basic('b', 0.55, 0.45), basic('c', 0.85, 0.55)];
      const RINGS = isMobile ? 24 : 42;
      const u0 = 1.3 / (N - 1);
      const u1 = 2.8 / (N - 1);
      for (let k = 0; k < RINGS; k++) {
        const u = u0 + ((u1 - u0) * k) / (RINGS - 1);
        const pos = camCurve.getPoint(u);
        const tan = camCurve.getTangent(u);
        const holder = new THREE.Group();
        holder.position.copy(pos);
        holder.lookAt(pos.clone().add(tan));
        const mesh = new THREE.Mesh(geos[k % 3], mats[k % 3]);
        mesh.rotation.z = Math.random() * Math.PI * 2;
        holder.add(mesh);
        tunnel.add(holder);
        tunnelSpin.push({ mesh, speed: (k % 2 ? 1 : -1) * (0.1 + Math.random() * 0.3) });
      }
    }
    addLandmark(tunnel, 2, 2.2, false);

    // ---------- 03 Projects: carousel of floating screens ----------
    const gallery = new THREE.Group();
    const carousel = new THREE.Group();
    gallery.add(carousel);
    {
      const panelGeo = track(new THREE.PlaneGeometry(3.4, 4.6));
      const edgeGeo = track(new THREE.EdgesGeometry(panelGeo));
      const barGeo = track(new THREE.PlaneGeometry(1, 0.16));
      const fill = basic('a', 0.08, 0.07);
      const edge = lineMat('b', 0.85, 0.7);
      const bar1 = basic('c', 0.6, 0.45);
      const bar2 = basic('b', 0.35, 0.3);
      const PANELS = 8;
      const R = 13;
      for (let k = 0; k < PANELS; k++) {
        const ang = (k / PANELS) * Math.PI * 2;
        const g = new THREE.Group();
        g.position.set(Math.cos(ang) * R, Math.sin(k * 1.7) * 1.6, Math.sin(ang) * R);
        g.lookAt(0, g.position.y, 0);
        g.add(new THREE.Mesh(panelGeo, fill));
        g.add(new THREE.LineSegments(edgeGeo, edge));
        const header = new THREE.Mesh(barGeo, bar1);
        header.scale.x = 2.6;
        header.position.set(0, 1.85, 0.01);
        g.add(header);
        for (let b = 0; b < 5; b++) {
          const bar = new THREE.Mesh(barGeo, bar2);
          const w = 0.8 + Math.random() * 1.8;
          bar.scale.x = w;
          bar.position.set(-1.3 + w / 2, 1.1 - b * 0.55, 0.01);
          g.add(bar);
        }
        carousel.add(g);
      }
    }
    addLandmark(gallery, 3, 1.6, true);

    // ---------- 04 Skills: neural constellation ----------
    const constellation = new THREE.Group();
    {
      const NODES = isMobile ? 80 : 120;
      const R = 6;
      const pts: THREE.Vector3[] = [];
      const golden = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < NODES; i++) {
        const y = 1 - (i / (NODES - 1)) * 2;
        const r = Math.sqrt(1 - y * y);
        const th = golden * i;
        pts.push(new THREE.Vector3(Math.cos(th) * r * R, y * R, Math.sin(th) * r * R));
      }
      const ng = track(new THREE.BufferGeometry().setFromPoints(pts));
      constellation.add(new THREE.Points(ng, pointsMat('b', 0.5, 1, 0.9)));
      const seg: number[] = [];
      for (let i = 0; i < NODES; i++)
        for (let j = i + 1; j < NODES; j++)
          if (pts[i].distanceTo(pts[j]) < 2.3) seg.push(pts[i].x, pts[i].y, pts[i].z, pts[j].x, pts[j].y, pts[j].z);
      const eg = track(new THREE.BufferGeometry());
      eg.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
      constellation.add(new THREE.LineSegments(eg, lineMat('a', 0.4, 0.35)));
      const outer = track(new THREE.EdgesGeometry(track(new THREE.IcosahedronGeometry(7.8, 1))));
      constellation.add(new THREE.LineSegments(outer, lineMat('c', 0.14, 0.18)));
      const glow = new THREE.Sprite(spriteMat('a', 0.35, 0.12));
      glow.scale.setScalar(9);
      constellation.add(glow);
    }
    addLandmark(constellation, 4);

    // ---------- 05 Education: gyroscope + crystal ----------
    const gyro = new THREE.Group();
    const gyroRings: { g: THREE.Group; ax: THREE.Vector3; speed: number }[] = [];
    let crystal: THREE.Mesh;
    {
      const octa = track(new THREE.OctahedronGeometry(1.7, 0));
      crystal = new THREE.Mesh(
        octa,
        track(new THREE.MeshNormalMaterial({ flatShading: true, transparent: true, opacity: 0.9 }))
      );
      crystal.add(new THREE.LineSegments(track(new THREE.EdgesGeometry(octa)), lineMat('e', 0.8, 0.6)));
      gyro.add(crystal);
      const small = track(new THREE.SphereGeometry(0.13, 10, 10));
      (['a', 'b', 'c', 'd'] as const).forEach((key, i) => {
        const r = 3 + i * 0.7;
        const g = new THREE.Group();
        g.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, 0);
        g.add(new THREE.Mesh(track(new THREE.TorusGeometry(r, 0.045, 8, 140)), basic(key, 0.8, 0.7)));
        const s = new THREE.Mesh(small, basic(key, 1, 1));
        s.position.x = r;
        g.add(s);
        gyro.add(g);
        gyroRings.push({
          g,
          ax: new THREE.Vector3(Math.random(), Math.random(), Math.random()).normalize(),
          speed: 0.25 + i * 0.12,
        });
      });
    }
    addLandmark(gyro, 5);

    // ---------- 06 Contact: galaxy + portal ----------
    const finale = new THREE.Group();
    const galaxy = new THREE.Group();
    const portal = new THREE.Group();
    {
      const G = isMobile ? 4000 : 9000;
      const R = 24;
      const pos = new Float32Array(G * 3);
      const col = new Float32Array(G * 3);
      const mixT = new Float32Array(G);
      for (let i = 0; i < G; i++) {
        const r = Math.pow(Math.random(), 1.5) * R;
        const branch = ((i % 3) / 3) * Math.PI * 2;
        const spin = r * 0.32;
        const spread = (1 - r / R) * 0.6 + 0.25;
        const rnd = () => Math.pow(Math.random(), 3) * (Math.random() < 0.5 ? -1 : 1) * spread * 3;
        pos.set(
          [Math.cos(branch + spin) * r + rnd(), rnd() * 0.4, Math.sin(branch + spin) * r + rnd()],
          i * 3
        );
        mixT[i] = r / R;
      }
      const gg = track(new THREE.BufferGeometry());
      gg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const colAttr = new THREE.BufferAttribute(col, 3);
      gg.setAttribute('color', colAttr);
      const gm = track(
        new THREE.PointsMaterial({
          size: 0.17,
          map: dot,
          vertexColors: true,
          transparent: true,
          depthWrite: false,
          sizeAttenuation: true,
        })
      );
      galaxy.add(new THREE.Points(gg, gm));
      galaxy.rotation.x = 1.15;
      galaxy.position.set(0, -2, -16);
      extraTheme.push(() => {
        const p = light ? PAL.light : PAL.dark;
        const inner = new THREE.Color(p.d);
        const mid = new THREE.Color(p.a);
        const outer = new THREE.Color(p.b);
        const c = new THREE.Color();
        for (let i = 0; i < G; i++) {
          const t = mixT[i];
          if (t < 0.4) c.copy(inner).lerp(mid, t / 0.4);
          else c.copy(mid).lerp(outer, (t - 0.4) / 0.6);
          col.set([c.r, c.g, c.b], i * 3);
        }
        colAttr.needsUpdate = true;
        gm.opacity = light ? 0.75 : 0.9;
        gm.blending = light ? THREE.NormalBlending : THREE.AdditiveBlending;
        gm.needsUpdate = true;
      });

      portal.add(new THREE.Mesh(track(new THREE.TorusGeometry(7, 0.07, 10, 160)), basic('b', 0.9, 0.8)));
      const arc = new THREE.Mesh(track(new THREE.TorusGeometry(7.9, 0.03, 8, 160, Math.PI * 1.4)), basic('c', 0.6, 0.5));
      portal.add(arc);
      const arc2 = new THREE.Mesh(track(new THREE.TorusGeometry(8.6, 0.02, 8, 160, Math.PI * 0.7)), basic('d', 0.6, 0.5));
      portal.add(arc2);
      const glow = new THREE.Sprite(spriteMat('a', 0.28, 0.1));
      glow.scale.setScalar(20);
      portal.add(glow);
      portal.position.set(0, 0, -6);
      finale.add(galaxy, portal);
    }
    addLandmark(finale, 6, 1.9);

    // ---------- global: starfield, warp streaks, nebulae ----------
    const S = isMobile ? 1800 : 3500;
    const zMin = -(N - 1) * GAP - 70;
    const zMax = 40;
    const starPos = new Float32Array(S * 3);
    const streakPos = new Float32Array(S * 6);
    const streakEnd = new Float32Array(S * 2);
    for (let i = 0; i < S; i++) {
      const x = (Math.random() - 0.5) * 120;
      const y = (Math.random() - 0.5) * 90;
      const z = zMin + Math.random() * (zMax - zMin);
      starPos.set([x, y, z], i * 3);
      streakPos.set([x, y, z, x, y, z], i * 6);
      streakEnd[i * 2 + 1] = 1;
    }
    const starGeo = track(new THREE.BufferGeometry());
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    scene.add(new THREE.Points(starGeo, pointsMat('e', 0.25, 0.65, 0.3)));

    const streakGeo = track(new THREE.BufferGeometry());
    streakGeo.setAttribute('position', new THREE.BufferAttribute(streakPos, 3));
    streakGeo.setAttribute('aEnd', new THREE.BufferAttribute(streakEnd, 1));
    const streakMat = track(
      new THREE.ShaderMaterial({
        vertexShader: STREAK_VERT,
        fragmentShader: STREAK_FRAG,
        transparent: true,
        depthWrite: false,
        uniforms: {
          uStretch: { value: 0 },
          uColor: { value: new THREE.Color() },
          uOpacity: { value: 0 },
        },
      })
    );
    const streaks = new THREE.LineSegments(streakGeo, streakMat);
    streaks.frustumCulled = false;
    scene.add(streaks);
    extraTheme.push(() => {
      streakMat.uniforms.uColor.value.set(light ? PAL.light.a : PAL.dark.e);
      streakMat.blending = light ? THREE.NormalBlending : THREE.AdditiveBlending;
      streakMat.needsUpdate = true;
    });

    const nebulaKeys: Key[] = ['a', 'b', 'c', 'd'];
    base.forEach((b, i) => {
      [-1, 1].forEach((s, j) => {
        const sp = new THREE.Sprite(spriteMat(nebulaKeys[(i + j) % 4], 0.09, 0.04));
        sp.position.set(b.x + s * (14 + Math.random() * 6), b.y + (Math.random() - 0.5) * 10, b.z - 25);
        sp.scale.setScalar(38 + Math.random() * 18);
        scene.add(sp);
      });
    });

    // ---------- theme ----------
    const applyTheme = () => {
      const p = light ? PAL.light : PAL.dark;
      themed.forEach(({ mat, key, dOp, lOp }) => {
        mat.color.set(p[key]);
        mat.opacity = light ? lOp : dOp;
        mat.blending = light ? THREE.NormalBlending : THREE.AdditiveBlending;
        mat.needsUpdate = true;
      });
      fog.color.set(p.bg);
      extraTheme.forEach((f) => f());
    };
    applyTheme();

    // ---------- layout (responsive landmark placement) ----------
    let wide = window.innerWidth / window.innerHeight > 1.1;
    const place = (obj: THREE.Object3D, i: number, x: number, y = 0, z = 0) => {
      obj.position.copy(base[i]).add(new THREE.Vector3(wide ? x : x * 0.25, wide ? y : y - 2, z));
    };
    const layout = () => {
      place(core, 0, 3.4, 0, 0);
      place(helixHolder, 1, 12, 0, -4);
      gallery.position.copy(base[3]).add(new THREE.Vector3(0, 0, -8));
      place(constellation, 4, -12, 0, -4);
      place(gyro, 5, 12, 0, -4);
      finale.position.copy(base[6]);
      landmarks.forEach((l) => {
        if (l.obj === core) l.baseScale = wide ? 1 : 0.75;
      });
    };
    layout();

    // ---------- scroll → progress mapping ----------
    let anchors: number[] = [];
    const measure = () => {
      const vh = window.innerHeight;
      const maxScroll = Math.max(document.documentElement.scrollHeight - vh, 0);
      anchors = STORY_SECTIONS.map((id) => {
        const el = document.getElementById(id);
        if (!el) return 0;
        const r = el.getBoundingClientRect();
        return r.top + window.scrollY + r.height / 2;
      });
      anchors[0] = Math.min(anchors[0], vh / 2);
      anchors[N - 1] = Math.min(anchors[N - 1], maxScroll + vh / 2);
      for (let i = 1; i < N; i++) anchors[i] = Math.max(anchors[i], anchors[i - 1] + 1);
    };
    // Dwell at each station while its section is being read, then fly.
    const plateau = (f: number) => smooth(clamp01((f - 0.18) / 0.64));
    const computeTarget = () => {
      const s = window.scrollY + window.innerHeight / 2;
      if (s <= anchors[0]) return 0;
      for (let i = 0; i < N - 1; i++) {
        if (s < anchors[i + 1]) return i + plateau((s - anchors[i]) / (anchors[i + 1] - anchors[i]));
      }
      return N - 1;
    };
    measure();

    let target = computeTarget();
    let p = target;
    let speed = 0;
    let roll = 0;
    let lastSent = -1;
    let mx = 0;
    let my = 0;
    let cmx = 0;
    let cmy = 0;
    const camPos = new THREE.Vector3();
    const lookPos = new THREE.Vector3();
    const tan = new THREE.Vector3();

    const frame = (dt: number, t: number) => {
      const prev = p;
      p = reduce ? target : p + (target - p) * (1 - Math.exp(-dt * 3.2));
      if (Math.abs(target - p) < 1e-4) p = target;
      const vel = dt > 0 ? Math.abs(p - prev) / dt : 0;
      speed += (vel - speed) * Math.min(1, dt * 6);
      cmx += (mx - cmx) * Math.min(1, dt * 3);
      cmy += (my - cmy) * Math.min(1, dt * 3);

      const u = p / (N - 1);
      camCurve.getPoint(u, camPos);
      lookCurve.getPoint(u, lookPos);
      camCurve.getTangent(u, tan);
      camPos.x += cmx * 0.9;
      camPos.y -= cmy * 0.6;
      camera.position.copy(camPos);
      camera.lookAt(lookPos);
      const travel = Math.sin(Math.PI * (p - Math.floor(p)));
      roll += (-tan.x * 0.35 * travel - roll) * Math.min(1, reduce ? 1 : dt * 4);
      camera.rotateZ(roll);

      const fov = BASE_FOV + Math.min(speed * 10, 14);
      if (Math.abs(camera.fov - fov) > 0.01) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      streakMat.uniforms.uStretch.value = Math.min(speed * 26, 10);
      streakMat.uniforms.uOpacity.value = Math.min(speed * 2.5, 1) * (light ? 0.35 : 0.6);

      // Landmarks: only visible near their station; grow in as you arrive.
      for (const l of landmarks) {
        const d = Math.abs(p - l.station);
        l.obj.visible = d < l.range;
        if (l.obj.visible && l.scaleIn) l.obj.scale.setScalar(l.baseScale * (0.45 + 0.55 * smooth(clamp01(1.15 - d))));
      }

      // Animations
      coreMat.uniforms.uTime.value = t;
      coreMat.uniforms.uEnergy.value = Math.min(1, speed * 2.5);
      core.rotation.y = t * 0.25 + cmx * 0.3;
      core.rotation.x = cmy * 0.25;
      shell.rotation.set(t * 0.12, -t * 0.22, 0);
      coreOrbits.forEach(({ g, speed: s }) => (g.rotation.y = t * s));

      helix.rotation.y = t * 0.35 + p * 0.8;

      tunnelSpin.forEach(({ mesh, speed: s }) => (mesh.rotation.z += s * dt));

      carousel.rotation.y = t * 0.05 + (p - 3) * 1.4;

      constellation.rotation.y = t * 0.08 + p * 0.5;
      constellation.rotation.x = Math.sin(t * 0.2) * 0.2;

      crystal.rotation.set(t * 0.4, t * 0.6, 0);
      gyroRings.forEach(({ g, ax, speed: s }) => g.rotateOnAxis(ax, s * dt));

      galaxy.rotation.y = t * 0.04;
      portal.rotation.z = t * 0.1;
      portal.children[1].rotation.z = -t * 0.35;
      portal.children[2].rotation.z = t * 0.5;

      if (Math.abs(p - lastSent) > 0.003) {
        lastSent = p;
        window.dispatchEvent(new CustomEvent<number>(STORY_EVENT, { detail: p }));
      }

      renderer.render(scene, camera);
    };

    // ---------- events ----------
    const redrawIfStatic = () => {
      if (reduce) frame(0, 0);
    };
    const onScroll = () => {
      target = computeTarget();
      redrawIfStatic();
    };
    const onPointer = (e: PointerEvent) => {
      mx = (e.clientX / window.innerWidth - 0.5) * 2;
      my = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    const onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPR));
      renderer.setSize(w, h, false);
      wide = w / h > 1.1;
      layout();
      measure();
      target = computeTarget();
      redrawIfStatic();
    };
    const ro = new ResizeObserver(() => {
      measure();
      target = computeTarget();
    });
    ro.observe(document.body);
    const mo = new MutationObserver(() => {
      const next = document.documentElement.classList.contains('light');
      if (next === light) return;
      light = next;
      applyTheme();
      redrawIfStatic();
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    if (!reduce) window.addEventListener('pointermove', onPointer, { passive: true });

    let raf = 0;
    if (reduce) {
      frame(0, 0);
    } else {
      const clock = new THREE.Clock();
      const loop = () => {
        raf = requestAnimationFrame(loop);
        const dt = Math.min(clock.getDelta(), 0.05);
        frame(dt, clock.elapsedTime);
      };
      loop();
    }

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointer);
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 h-full w-full"
    />
  );
}
