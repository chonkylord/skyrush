// Shared custom-track spline compiler, themes, piece generators, starter templates,
// 2D thumbnail renderer, and cloud + localStorage map repository.
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';
import { api, SkyCloud } from './cloud.js';

export const MAX_SLOTS = 2;
export const MIN_NODES = 4;
export const MAX_NODES = 90;
export const MAX_PROPS = 60;
export const MIN_Y = 14;
export const MAX_Y = 160;
export const MAX_COORD = 580;

// ---- Theme, Music, Decor Catalogs --------------------------------------------

export const THEME_PRESETS = [
  {
    id: 'meadow', label: 'Meadow Sky',
    theme: { sky: [0x6fb7ff, 0xd8f0ff], ground: 0x7cc45c, road: 0x434957, accent: 0xff7a2f, fog: 0xbfe2ff },
  },
  {
    id: 'canyon', label: 'Golden Canyon',
    theme: { sky: [0xff9e5c, 0xffe7c8], ground: 0xc98a52, road: 0x3a3440, accent: 0x2fd4ff, fog: 0xffd6b8 },
  },
  {
    id: 'funk', label: 'Russian Funk',
    theme: {
      sky: [0x4f9eff, 0xe4f3ff], ground: 0x86b95f, road: 0x3d4150, accent: 0xd62718, fog: 0xcfe8ff,
      walls: [0xffffff, 0x1c58d6, 0xd62718], walls2: [0x0046ae, 0xffd200, 0xcc092f],
    },
  },
  {
    id: 'samosa', label: 'Samosa Sunset',
    theme: { sky: [0xffa900, 0xffeccc], ground: 0xcca268, road: 0x8a7461, accent: 0xff6a33, fog: 0xf5e0c3 },
  },
  {
    id: 'africanium', label: 'Savanna Dusk',
    theme: { sky: [0x87cffa, 0xd8d8b8], ground: 0xa57c4a, road: 0x646464, accent: 0xcc9933, fog: 0xd8d8b8 },
  },
  {
    id: 'gymbros', label: 'Iron Arena',
    theme: { sky: [0x787878, 0xa0a0a0], ground: 0x666666, road: 0x333333, accent: 0xff0000, fog: 0xa0a0a0 },
  },
  {
    id: 'border', label: 'Desert Ridge',
    theme: { sky: [0xffd099, 0xffebb6], ground: 0xcd9d66, road: 0x999999, accent: 0xffa900, fog: 0xf5e0c3 },
  },
  {
    id: 'finalmatushka', label: 'Boss Citadel',
    theme: {
      sky: [0x787878, 0xa0a0a0], ground: 0xc0c0c0, road: 0x444444, accent: 0x3366ff, fog: 0xdddddd,
      walls: [0xffffff, 0x888888, 0x444444],
    },
  },
  {
    id: 'neon', label: 'Midnight Neon',
    theme: {
      sky: [0x090b1a, 0x1b2044], ground: 0x151a2e, road: 0x222638, accent: 0x00f0ff, fog: 0x1a1f40,
      walls: [0x00f0ff, 0xff2e97, 0x222638],
    },
  },
];

export const DECOR_OPTIONS = [
  { id: 'none', label: 'None (Clean)' },
  { id: 'africanium', label: 'Africanium Decor' },
  { id: 'funk', label: 'Russian Funk Decor' },
  { id: 'samosa', label: 'Samosa Land Decor' },
  { id: 'gymbros', label: 'Gymbros Decor' },
  { id: 'border', label: 'Border Decor' },
  { id: 'finalmatushka', label: 'Final Матушка Decor' },
];

export const PROP_CATALOG = [
  { id: 'tree', label: 'Pine Tree', icon: '🌲', lift: 0, hint: 'Low-poly pine tree' },
  { id: 'palm', label: 'Palm Tree', icon: '🌴', lift: 0, hint: 'Tropical palm tree' },
  { id: 'rock', label: 'Boulder', icon: '🪨', lift: 0, hint: 'Faceted rock cluster' },
  { id: 'cactus', label: 'Cactus', icon: '🌵', lift: 0, hint: 'Desert saguaro cactus' },
  { id: 'house', label: 'Cabin', icon: '🏠', lift: 0, hint: 'Low-poly trackside cabin' },
  { id: 'tower', label: 'Spire Tower', icon: '🗼', lift: 0, hint: 'Tall landmark spire' },
  { id: 'flag', label: 'Race Flag', icon: '🚩', lift: 0, hint: 'Racing pennant pole' },
  { id: 'arch', label: 'Sky Arch', icon: '⛩', lift: 0, hint: 'Decorative rainbow/accent arch' },
  { id: 'ring', label: 'Stunt Ring', icon: '⭕', lift: 10, hint: 'Floating sky stunt hoop' },
  { id: 'crystal', label: 'Sky Crystal', icon: '💎', lift: 2, hint: 'Glowing low-poly crystal' },
];

export function terrainHeightAt(x, z, cx = 0, cz = 0) {
  let y = 3 * Math.sin(0.011 * x) + 3 * Math.sin(0.014 * z + 1.3) + 4 * Math.sin(0.006 * (x + z));
  const d = Math.hypot(x - cx, z - cz);
  const a = Math.atan2(z - cz, x - cx);
  if (d > 650) {
    y += Math.min(1, (d - 650) / 500) * (90 + 70 * Math.sin(7 * a + 0.5) + 40 * Math.sin(13 * a + 0.004 * x));
  }
  return y;
}

const flatMat = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, flatShading: true, ...extra });

export function createPropMesh(type, accentColor = 0xff6a2b) {
  const g = new THREE.Group();
  switch (type) {
    case 'tree': {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.95, 5, 6), flatMat(0x7a5230));
      trunk.position.y = 2.5;
      const c1 = new THREE.Mesh(new THREE.ConeGeometry(4.4, 8, 6), flatMat(0x2f7d44));
      c1.position.y = 7.5;
      const c2 = new THREE.Mesh(new THREE.ConeGeometry(3.4, 7, 6), flatMat(0x3a9452));
      c2.position.y = 11.8;
      const c3 = new THREE.Mesh(new THREE.ConeGeometry(2.2, 5.5, 6), flatMat(0x47ab60));
      c3.position.y = 15.4;
      g.add(trunk, c1, c2, c3);
      break;
    }
    case 'palm': {
      const trunkMat = flatMat(0x9a6d3b);
      for (let i = 0; i < 5; i++) {
        const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.55 - i * 0.05, 0.7 - i * 0.05, 3, 6), trunkMat);
        seg.position.set(i * 0.55, 1.5 + i * 2.8, 0);
        seg.rotation.z = -0.14 - i * 0.04;
        g.add(seg);
      }
      const leafMat = flatMat(0x42a84b);
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        const leaf = new THREE.Mesh(new THREE.ConeGeometry(1.1, 6.2, 4), leafMat);
        leaf.position.set(2.5 + Math.cos(ang) * 2.4, 14.8, Math.sin(ang) * 2.4);
        leaf.rotation.z = -Math.PI * 0.38;
        leaf.rotation.y = -ang;
        g.add(leaf);
      }
      break;
    }
    case 'rock': {
      const m1 = flatMat(0x7e838c);
      const m2 = flatMat(0x696e78);
      const r1 = new THREE.Mesh(new THREE.DodecahedronGeometry(4.2, 0), m1);
      r1.scale.set(1.3, 0.85, 1.1);
      r1.position.set(0, 2.8, 0);
      const r2 = new THREE.Mesh(new THREE.DodecahedronGeometry(2.6, 0), m2);
      r2.position.set(3.4, 1.8, 1.8);
      const r3 = new THREE.Mesh(new THREE.DodecahedronGeometry(2.0, 0), m1);
      r3.position.set(-2.8, 1.4, -1.6);
      g.add(r1, r2, r3);
      break;
    }
    case 'cactus': {
      const mat = flatMat(0x3f9142);
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.0, 10, 7), mat);
      body.position.y = 5;
      const armL = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.6, 3.6, 6), mat);
      armL.position.set(-2.1, 6.6, 0);
      const jointL = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.0, 1.0), mat);
      jointL.position.set(-1.2, 5.2, 0);
      const armR = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.6, 3.2, 6), mat);
      armR.position.set(2.0, 7.6, 0);
      const jointR = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.0, 1.0), mat);
      jointR.position.set(1.1, 6.3, 0);
      g.add(body, armL, jointL, armR, jointR);
      break;
    }
    case 'house': {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(8, 5.5, 9), flatMat(0xf0e4d0));
      wall.position.y = 2.75;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(7.2, 4.4, 4), flatMat(accentColor));
      roof.position.y = 7.7;
      roof.rotation.y = Math.PI / 4;
      const door = new THREE.Mesh(new THREE.BoxGeometry(1.7, 3.0, 0.3), flatMat(0x6b4423));
      door.position.set(0, 1.5, 4.55);
      const win = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, 0.3), flatMat(0x7fd8ff, { emissive: 0x225577 }));
      win.position.set(2.4, 3.2, 4.55);
      const win2 = win.clone();
      win2.position.x = -2.4;
      g.add(wall, roof, door, win, win2);
      break;
    }
    case 'tower': {
      const base = new THREE.Mesh(new THREE.BoxGeometry(6, 14, 6), flatMat(0xd9dde6));
      base.position.y = 7;
      const mid = new THREE.Mesh(new THREE.BoxGeometry(4.5, 10, 4.5), flatMat(0xbcc4d4));
      mid.position.y = 19;
      const spire = new THREE.Mesh(new THREE.ConeGeometry(3.8, 10, 4), flatMat(accentColor));
      spire.position.y = 29;
      spire.rotation.y = Math.PI / 4;
      const orb = new THREE.Mesh(new THREE.OctahedronGeometry(1.5, 0), flatMat(0xffffff, { emissive: accentColor }));
      orb.position.y = 35.5;
      g.add(base, mid, spire, orb);
      break;
    }
    case 'flag': {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 13, 6), flatMat(0xeeeeee));
      pole.position.y = 6.5;
      const banner = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.8, 0.22), flatMat(accentColor, { emissive: new THREE.Color(accentColor).multiplyScalar(0.2) }));
      banner.position.set(2.9, 11.2, 0);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), flatMat(0xffd23f));
      tip.position.y = 13.2;
      g.add(pole, banner, tip);
      break;
    }
    case 'arch': {
      const postMat = flatMat(0xf4f6fb);
      const topMat = flatMat(accentColor, { emissive: new THREE.Color(accentColor).multiplyScalar(0.25) });
      const left = new THREE.Mesh(new THREE.BoxGeometry(1.6, 13, 1.6), postMat);
      left.position.set(-9.5, 6.5, 0);
      const right = new THREE.Mesh(new THREE.BoxGeometry(1.6, 13, 1.6), postMat);
      right.position.set(9.5, 6.5, 0);
      const beam = new THREE.Mesh(new THREE.BoxGeometry(21.4, 2.2, 2.0), topMat);
      beam.position.set(0, 13.5, 0);
      g.add(left, right, beam);
      break;
    }
    case 'ring': {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(9.5, 0.95, 8, 24),
        flatMat(accentColor, { emissive: new THREE.Color(accentColor).multiplyScalar(0.35) }),
      );
      ring.position.y = 9.5;
      const inner = new THREE.Mesh(
        new THREE.TorusGeometry(8.1, 0.35, 6, 24),
        flatMat(0xffffff, { emissive: 0x444444 }),
      );
      inner.position.y = 9.5;
      g.add(ring, inner);
      break;
    }
    case 'crystal': {
      const cMat = flatMat(accentColor, { emissive: new THREE.Color(accentColor).multiplyScalar(0.35) });
      const main = new THREE.Mesh(new THREE.OctahedronGeometry(3.2, 0), cMat);
      main.scale.set(0.85, 2.2, 0.85);
      main.position.y = 6.8;
      const s1 = new THREE.Mesh(new THREE.OctahedronGeometry(1.9, 0), cMat);
      s1.scale.set(0.8, 1.8, 0.8);
      s1.position.set(2.4, 3.6, 1.0);
      s1.rotation.z = -0.35;
      const s2 = new THREE.Mesh(new THREE.OctahedronGeometry(1.6, 0), cMat);
      s2.scale.set(0.8, 1.6, 0.8);
      s2.position.set(-2.2, 3.2, -0.8);
      s2.rotation.z = 0.32;
      g.add(main, s1, s2);
      break;
    }
    default: {
      const box = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), flatMat(accentColor));
      box.position.y = 2;
      g.add(box);
    }
  }
  return g;
}

export function buildCustomPropsGroup(props = [], accentColor = 0xff6a2b) {
  const group = new THREE.Group();
  for (let i = 0; i < props.length; i++) {
    const p = props[i];
    if (!p || !p.type) continue;
    const mesh = createPropMesh(p.type, accentColor);
    mesh.position.set(p.x, p.y, p.z);
    mesh.rotation.y = p.rot || 0;
    mesh.scale.setScalar(p.scale || 1);
    mesh.userData = { kind: 'prop', propIdx: i };
    group.add(mesh);
  }
  return group;
}

export function resolveTheme(data) {
  if (data.theme === 'custom' && data.customTheme) {
    const c = data.customTheme;
    return {
      sky: [c.skyTop ?? 0x4f9eff, c.skyBot ?? 0xd8f0ff],
      ground: c.ground ?? 0x7cc45c,
      road: c.road ?? 0x3d4150,
      accent: c.accent ?? 0xff6a2b,
      fog: c.skyBot ?? 0xd8f0ff,
    };
  }
  const found = THEME_PRESETS.find((t) => t.id === data.theme) || THEME_PRESETS[0];
  return found.theme;
}

// ---- Cubic Bezier Handle Resolution & Evaluation -----------------------------

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const smoothstep = (t) => t * t * (3 - 2 * t);

/**
 * Compute explicit world-space relative in/out tangent handles for every node.
 * Nodes without explicit handle offsets get automatic smooth Catmull-Rom tangents
 * clamped by adjacent segment lengths so stretched segments never form loops.
 */
export function resolveNodeHandles(nodes) {
  const n = nodes.length;
  const out = new Array(n);
  const _in = new Array(n);

  for (let i = 0; i < n; i++) {
    const cur = nodes[i];
    let autoOut, autoIn;

    if (n === 1) {
      autoOut = new THREE.Vector3(0, 0, -15);
      autoIn = new THREE.Vector3(0, 0, 15);
    } else if (i === 0) {
      const d = new THREE.Vector3(nodes[1].x - cur.x, nodes[1].y - cur.y, nodes[1].z - cur.z);
      autoOut = d.clone().multiplyScalar(0.33);
      autoIn = autoOut.clone().negate();
    } else if (i === n - 1) {
      const d = new THREE.Vector3(nodes[n - 2].x - cur.x, nodes[n - 2].y - cur.y, nodes[n - 2].z - cur.z);
      autoIn = d.clone().multiplyScalar(0.33);
      autoOut = autoIn.clone().negate();
    } else {
      const prev = nodes[i - 1];
      const next = nodes[i + 1];
      const vPrev = new THREE.Vector3(cur.x - prev.x, cur.y - prev.y, cur.z - prev.z);
      const vNext = new THREE.Vector3(next.x - cur.x, next.y - cur.y, next.z - cur.z);
      const lPrev = Math.max(1, vPrev.length());
      const lNext = Math.max(1, vNext.length());
      const dir = new THREE.Vector3(next.x - prev.x, next.y - prev.y, next.z - prev.z);
      if (dir.lengthSq() < 1e-4) dir.copy(vNext);
      if (dir.lengthSq() < 1e-4) dir.set(0, 0, -1);
      dir.normalize();
      autoIn = dir.clone().multiplyScalar(-Math.min(lPrev * 0.36, 90));
      autoOut = dir.clone().multiplyScalar(Math.min(lNext * 0.36, 90));
    }

    _in[i] = (isNum(cur.inX) && isNum(cur.inY) && isNum(cur.inZ))
      ? new THREE.Vector3(cur.inX, cur.inY, cur.inZ)
      : autoIn;
    out[i] = (isNum(cur.outX) && isNum(cur.outY) && isNum(cur.outZ))
      ? new THREE.Vector3(cur.outX, cur.outY, cur.outZ)
      : autoOut;
  }

  return { inHandles: _in, outHandles: out };
}

export function evalBezier(p0, p1, p2, p3, t, target = new THREE.Vector3()) {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return target.set(
    a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    a * p0.y + b * p1.y + c * p2.y + d * p3.y,
    a * p0.z + b * p1.z + c * p2.z + d * p3.z,
  );
}

/**
 * Split segment (index -> index+1) at t=0.5 using De Casteljau's algorithm
 * so inserting a bend point preserves the exact curve shape.
 */
export function splitSegmentNodes(nodes, segIdx) {
  if (segIdx < 0 || segIdx >= nodes.length - 1 || nodes.length >= MAX_NODES) return null;
  const { inHandles, outHandles } = resolveNodeHandles(nodes);
  const a = nodes[segIdx];
  const b = nodes[segIdx + 1];
  const P0 = new THREE.Vector3(a.x, a.y, a.z);
  const P1 = P0.clone().add(outHandles[segIdx]);
  const P3 = new THREE.Vector3(b.x, b.y, b.z);
  const P2 = P3.clone().add(inHandles[segIdx + 1]);

  const Q0 = P0.clone().lerp(P1, 0.5);
  const Q1 = P1.clone().lerp(P2, 0.5);
  const Q2 = P2.clone().lerp(P3, 0.5);
  const R0 = Q0.clone().lerp(Q1, 0.5);
  const R1 = Q1.clone().lerp(Q2, 0.5);
  const S = R0.clone().lerp(R1, 0.5);

  const outA = Q0.clone().sub(P0);
  const inS = R0.clone().sub(S);
  const outS = R1.clone().sub(S);
  const inB = Q2.clone().sub(P3);

  const next = nodes.map((n) => ({ ...n }));
  next[segIdx] = {
    ...next[segIdx],
    outX: round2(outA.x), outY: round2(outA.y), outZ: round2(outA.z),
  };
  if (isNum(a.inX) || !a.broken) {
    // Keep incoming tangent smooth if not broken and already auto
  }
  const midNode = {
    x: round2(S.x),
    y: round2(Math.max(MIN_Y, Math.min(MAX_Y, S.y))),
    z: round2(S.z),
    bank: round2(((a.bank || 0) + (b.bank || 0)) * 0.5),
    gap: false,
    cp: false,
    inX: round2(inS.x), inY: round2(inS.y), inZ: round2(inS.z),
    outX: round2(outS.x), outY: round2(outS.y), outZ: round2(outS.z),
  };
  next[segIdx + 1] = {
    ...next[segIdx + 1],
    inX: round2(inB.x), inY: round2(inB.y), inZ: round2(inB.z),
  };
  next.splice(segIdx + 1, 0, midNode);
  return next;
}

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Compile custom map nodes into evenly-spaced control points (~7m spacing)
 * compatible with track.js's buildTrack(). Also returns segment metrics for
 * builder telemetry & validation.
 */
export function compileCustomPoints(data) {
  const nodes = data?.nodes || [];
  if (nodes.length < 2) {
    return {
      points: [
        { x: 0, y: 30, z: 0, bank: 0, gap: false, cp: false },
        { x: 0, y: 30, z: -40, bank: 0, gap: false, cp: true },
        { x: 0, y: 30, z: -75, bank: 0, gap: false, cp: false },
      ],
      totalLength: 40,
      minY: 30,
      maxY: 30,
      checkpoints: 1,
      gaps: 0,
      warnings: ['Add at least 4 nodes to build a track.'],
    };
  }

  const { inHandles, outHandles } = resolveNodeHandles(nodes);
  const spacing = 7;
  const points = [];
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const p3 = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const prev = new THREE.Vector3();

  let totalLength = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  let gapCount = 0;
  let cpCount = 0;
  const warnings = [];

  points.push({
    x: nodes[0].x,
    y: nodes[0].y,
    z: nodes[0].z,
    bank: nodes[0].bank || 0,
    gap: false,
    cp: false,
  });
  minY = Math.min(minY, nodes[0].y);
  maxY = Math.max(maxY, nodes[0].y);

  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    p0.set(a.x, a.y, a.z);
    p1.copy(p0).add(outHandles[i]);
    p3.set(b.x, b.y, b.z);
    p2.copy(p3).add(inHandles[i + 1]);

    // Estimate arc length by 24 fine steps
    const FINE = 24;
    const cumLen = new Float32Array(FINE + 1);
    prev.copy(p0);
    for (let k = 1; k <= FINE; k++) {
      evalBezier(p0, p1, p2, p3, k / FINE, tmp);
      cumLen[k] = cumLen[k - 1] + tmp.distanceTo(prev);
      prev.copy(tmp);
    }
    const segLen = cumLen[FINE];
    totalLength += segLen;

    const isGap = i > 0 && i < nodes.length - 1 && !!a.gap;
    if (isGap) {
      gapCount++;
      if (segLen > 55) warnings.push(`Jump #${gapCount} is very long (${Math.round(segLen)}m) — make sure it's clearable!`);
    }

    const steps = Math.max(2, Math.round(segLen / spacing));
    const bankA = a.bank || 0;
    const bankB = b.bank || 0;

    for (let s = 1; s <= steps; s++) {
      const targetLen = (s / steps) * segLen;
      // Find t for targetLen via cumLen lookup
      let lo = 0;
      while (lo < FINE - 1 && cumLen[lo + 1] < targetLen) lo++;
      const span = Math.max(1e-5, cumLen[lo + 1] - cumLen[lo]);
      const frac = Math.max(0, Math.min(1, (targetLen - cumLen[lo]) / span));
      const t = (lo + frac) / FINE;

      evalBezier(p0, p1, p2, p3, t, tmp);
      if (isGap) {
        points[points.length - 1].gap = true;
      }
      const u = s / steps;
      const bank = bankA + (bankB - bankA) * smoothstep(u);
      const isLastOfSeg = s === steps;
      const isFinishNode = isLastOfSeg && i === nodes.length - 2;
      const isCp = isFinishNode || (isLastOfSeg && !!b.cp);
      if (isCp) cpCount++;

      const clampedY = Math.max(10, Math.min(200, tmp.y));
      minY = Math.min(minY, clampedY);
      maxY = Math.max(maxY, clampedY);

      points.push({
        x: tmp.x,
        y: clampedY,
        z: tmp.z,
        bank: isFinishNode ? bank * 0.5 : bank,
        gap: false,
        cp: isCp,
      });
    }
  }

  // Append a clean 35m braking run-off past the finish gate so players cross cleanly
  const lastIdx = points.length - 1;
  const lastPt = points[lastIdx];
  const prevPt = points[Math.max(0, lastIdx - 1)];
  const runDir = new THREE.Vector3(lastPt.x - prevPt.x, 0, lastPt.z - prevPt.z);
  if (runDir.lengthSq() < 1e-4) runDir.set(0, 0, -1);
  runDir.normalize();
  for (let r = 1; r <= 5; r++) {
    points.push({
      x: lastPt.x + runDir.x * spacing * r,
      y: lastPt.y,
      z: lastPt.z + runDir.z * spacing * r,
      bank: lastPt.bank * Math.max(0, 1 - r / 3),
      gap: false,
      cp: false,
    });
  }

  if (totalLength < 120) warnings.push('Track is quite short — add more pieces for a full race!');
  if (nodes.length < MIN_NODES) warnings.push(`Need at least ${MIN_NODES} nodes to publish.`);

  return {
    points,
    totalLength: Math.round(totalLength),
    minY: Math.round(minY),
    maxY: Math.round(maxY),
    checkpoints: cpCount,
    gaps: gapCount,
    warnings,
  };
}

/**
 * Convert a saved custom map record into a full SkyRush track definition
 * ready for buildTrack(), buildTrackMeshes(), and game.js.
 */
export function makeCustomTrackDef(record) {
  const data = record.data || {};
  const theme = resolveTheme(data);
  const decor = data.decor && data.decor !== 'none' ? data.decor : undefined;
  return {
    id: record.id,
    name: record.name || 'Untitled Map',
    difficulty: record.difficulty || 'Medium',
    width: Math.max(8, Math.min(20, Number(data.width) || 13)),
    music: 'custom',
    decor,
    props: Array.isArray(data.props) ? data.props : [],
    theme,
    custom: true,
    author: record.author || 'You',
    verified: !!record.verified,
    plays: Number(record.plays || 0),
    slot: record.slot,
    mapRecord: record,
    build() {
      return compileCustomPoints(data).points;
    },
  };
}

// ---- Piece Appender (Stamps turns, drops, jumps, chicanes, spirals) ----------

function getTipFrame(nodes) {
  const last = nodes[nodes.length - 1];
  const { outHandles } = resolveNodeHandles(nodes);
  const h = outHandles[nodes.length - 1];
  let yaw = 0;
  if (Math.hypot(h.x, h.z) > 0.05) {
    yaw = Math.atan2(h.x, -h.z);
  } else if (nodes.length >= 2) {
    const prev = nodes[nodes.length - 2];
    yaw = Math.atan2(last.x - prev.x, -(last.z - prev.z));
  }
  return { x: last.x, y: last.y, z: last.z, yaw, bank: last.bank || 0 };
}

function advanceArc(state, deg, radius, dy, bank, cp = false) {
  const rad = (deg * Math.PI) / 180;
  const steps = Math.abs(deg) > 100 ? 2 : 1;
  const subRad = rad / steps;
  const out = [];
  for (let i = 0; i < steps; i++) {
    const midYaw = state.yaw + subRad * 0.5;
    const chord = 2 * radius * Math.sin(Math.abs(subRad) * 0.5);
    state.x += Math.sin(midYaw) * chord;
    state.z += -Math.cos(midYaw) * chord;
    state.yaw += subRad;
    state.y = Math.max(MIN_Y, Math.min(MAX_Y, state.y + dy / steps));
    const isLast = i === steps - 1;
    out.push({
      x: round2(Math.max(-MAX_COORD, Math.min(MAX_COORD, state.x))),
      y: round2(state.y),
      z: round2(Math.max(-MAX_COORD, Math.min(MAX_COORD, state.z))),
      bank: isLast ? bank : Math.round(bank * 1.05),
      gap: false,
      cp: isLast && cp,
    });
  }
  return out;
}

function advanceStraight(state, len, dy = 0, bank = 0, cp = false) {
  state.x += Math.sin(state.yaw) * len;
  state.z += -Math.cos(state.yaw) * len;
  state.y = Math.max(MIN_Y, Math.min(MAX_Y, state.y + dy));
  return {
    x: round2(Math.max(-MAX_COORD, Math.min(MAX_COORD, state.x))),
    y: round2(state.y),
    z: round2(Math.max(-MAX_COORD, Math.min(MAX_COORD, state.z))),
    bank,
    gap: false,
    cp,
  };
}

export const PIECE_PALETTE = [
  { id: 'straight', label: 'Straight', icon: '┃', cat: 'basic', hint: '+50m flat straight' },
  { id: 'long', label: 'Speedway', icon: '║', cat: 'basic', hint: '+90m fast straight' },
  { id: 'turnL', label: 'Turn Left', icon: '↰', cat: 'turns', hint: '65° banked left curve' },
  { id: 'turnR', label: 'Turn Right', icon: '↱', cat: 'turns', hint: '65° banked right curve' },
  { id: 'hairpinL', label: 'Hairpin L', icon: '↶', cat: 'turns', hint: '160° steep banked left hairpin' },
  { id: 'hairpinR', label: 'Hairpin R', icon: '↷', cat: 'turns', hint: '160° steep banked right hairpin' },
  { id: 'chicane', label: 'S-Curve', icon: '∫', cat: 'turns', hint: 'Flowing left-right chicane' },
  { id: 'helix', label: 'Spiral', icon: '🌀', cat: 'stunts', hint: '240° banked corkscrew' },
  { id: 'climb', label: 'Hill Climb', icon: '↗', cat: 'elevation', hint: 'Smooth +14m uphill' },
  { id: 'drop', label: 'Mega Drop', icon: '↘', cat: 'elevation', hint: 'Dramatic -18m plunge' },
  { id: 'waves', label: 'Rollers', icon: '〰', cat: 'elevation', hint: 'Double up-down rhythm hills' },
  { id: 'jump', label: 'Jump Gap', icon: '⏫', cat: 'stunts', hint: 'Launch ramp + sky gap + landing' },
  { id: 'cp', label: 'Checkpoint', icon: '⚑', cat: 'basic', hint: 'Straight + checkpoint gate' },
];

export function appendPiece(nodes, pieceId) {
  if (nodes.length >= MAX_NODES - 3) return null;
  const next = nodes.map((n) => ({ ...n }));
  const st = getTipFrame(next);
  // Clear custom outHandle on previous last node so the new connection flows smoothly
  const last = next[next.length - 1];
  delete last.outX; delete last.outY; delete last.outZ;

  let added = [];
  switch (pieceId) {
    case 'straight':
      added = [advanceStraight(st, 50, 0, 0, false)];
      break;
    case 'long':
      added = [advanceStraight(st, 90, 0, 0, false)];
      break;
    case 'cp':
      added = [advanceStraight(st, 48, 0, 0, true)];
      break;
    case 'turnL':
      added = advanceArc(st, -65, 52, 0, -12, false);
      break;
    case 'turnR':
      added = advanceArc(st, 65, 52, 0, 12, false);
      break;
    case 'hairpinL':
      added = [
        ...advanceArc(st, -160, 36, 4, -22, false),
        advanceStraight(st, 32, 0, 0, true),
      ];
      break;
    case 'hairpinR':
      added = [
        ...advanceArc(st, 160, 36, 4, 22, false),
        advanceStraight(st, 32, 0, 0, true),
      ];
      break;
    case 'chicane':
      added = [
        ...advanceArc(st, -52, 42, 0, -11, false),
        ...advanceArc(st, 52, 42, 0, 11, true),
      ];
      break;
    case 'climb':
      added = [
        advanceStraight(st, 42, 8, 0, false),
        advanceStraight(st, 42, 6, 0, false),
      ];
      break;
    case 'drop': {
      // Ensure we don't plunge below floor; if low, lift slightly first
      const dropAmt = st.y > 38 ? -18 : Math.min(-8, MIN_Y - st.y);
      added = [
        advanceStraight(st, 36, dropAmt * 0.35, 0, false),
        advanceStraight(st, 44, dropAmt * 0.65, 0, true),
      ];
      break;
    }
    case 'waves':
      added = [
        advanceStraight(st, 36, 9, 0, false),
        advanceStraight(st, 36, -9, 0, false),
        advanceStraight(st, 36, 7, 0, false),
        advanceStraight(st, 36, -7, 0, true),
      ];
      break;
    case 'jump': {
      const launch = advanceStraight(st, 32, 4.5, 0, false);
      launch.gap = true;
      const land = advanceStraight(st, 22, -2, 0, false);
      const runout = advanceStraight(st, 44, -5, 0, true);
      added = [launch, land, runout];
      break;
    }
    case 'helix': {
      const dy = st.y > 55 ? -18 : 18;
      added = [
        ...advanceArc(st, 120, 42, dy * 0.5, 22, false),
        ...advanceArc(st, 120, 42, dy * 0.5, 22, true),
      ];
      break;
    }
    default:
      return null;
  }

  for (const node of added) {
    if (next.length < MAX_NODES) next.push(node);
  }
  return next;
}

// ---- Starter Templates -------------------------------------------------------

export const MAP_TEMPLATES = [
  {
    id: 'starter',
    label: 'Blank Starter',
    desc: 'Short flat launch straight ready to shape',
    build: () => ({
      version: 1,
      width: 14,
      theme: 'meadow',
      music: 'custom',
      decor: 'none',
      props: [],
      nodes: [
        { x: 0, y: 34, z: 0, bank: 0, gap: false, cp: false },
        { x: 0, y: 34, z: -55, bank: 0, gap: false, cp: false },
        { x: 32, y: 36, z: -110, bank: 10, gap: false, cp: true },
        { x: 92, y: 34, z: -125, bank: 0, gap: false, cp: false },
      ],
    }),
  },
  {
    id: 'rollercoaster',
    label: 'Sky Coaster',
    desc: 'Big drops, banked sweepers & a sky jump',
    build: () => ({
      version: 1,
      width: 13,
      theme: 'canyon',
      music: 'custom',
      decor: 'none',
      props: [
        { type: 'ring', x: -135, y: 30, z: -47, rot: 0, scale: 1.3 },
        { type: 'tower', x: -95, y: 2, z: -90, rot: 0.4, scale: 1.2 },
      ],
      nodes: [
        { x: 0, y: 52, z: 0, bank: 0, gap: false, cp: false },
        { x: 0, y: 52, z: -55, bank: 0, gap: false, cp: false },
        { x: -18, y: 32, z: -118, bank: -8, gap: false, cp: true },
        { x: -75, y: 26, z: -152, bank: -18, gap: false, cp: false },
        { x: -128, y: 32, z: -115, bank: -10, gap: false, cp: false },
        { x: -135, y: 38, z: -60, bank: 0, gap: true, cp: false },
        { x: -135, y: 35, z: -34, bank: 0, gap: false, cp: false },
        { x: -135, y: 26, z: 18, bank: 0, gap: false, cp: true },
        { x: -95, y: 36, z: 68, bank: 18, gap: false, cp: false },
        { x: -28, y: 42, z: 72, bank: 0, gap: false, cp: false },
      ],
    }),
  },
  {
    id: 'neon_drift',
    label: 'Neon Drift Circuit',
    desc: 'Wide high-speed hairpins & chicane flow',
    build: () => ({
      version: 1,
      width: 14,
      theme: 'neon',
      music: 'custom',
      decor: 'none',
      props: [
        { type: 'arch', x: 0, y: 36, z: -32, rot: 0, scale: 1 },
        { type: 'crystal', x: 75, y: 2, z: -45, rot: 0, scale: 2.0 },
      ],
      nodes: [
        { x: 0, y: 36, z: 0, bank: 0, gap: false, cp: false },
        { x: 0, y: 36, z: -65, bank: 0, gap: false, cp: false },
        { x: 45, y: 38, z: -125, bank: 16, gap: false, cp: false },
        { x: 112, y: 40, z: -120, bank: 22, gap: false, cp: true },
        { x: 148, y: 34, z: -68, bank: 18, gap: false, cp: false },
        { x: 115, y: 28, z: -12, bank: -14, gap: false, cp: false },
        { x: 138, y: 26, z: 50, bank: 14, gap: false, cp: true },
        { x: 92, y: 32, z: 105, bank: 16, gap: false, cp: false },
        { x: 25, y: 34, z: 105, bank: 0, gap: false, cp: false },
      ],
    }),
  },
  {
    id: 'mega_jump',
    label: 'Mega Jump Park',
    desc: 'Double sky jumps & giant downhill drop',
    build: () => ({
      version: 1,
      width: 15,
      theme: 'meadow',
      music: 'custom',
      decor: 'none',
      props: [
        { type: 'ring', x: 0, y: 38, z: -175, rot: 0, scale: 1.4 },
        { type: 'ring', x: 104, y: 42, z: -174, rot: 0, scale: 1.4 },
      ],
      nodes: [
        { x: 0, y: 64, z: 0, bank: 0, gap: false, cp: false },
        { x: 0, y: 64, z: -55, bank: 0, gap: false, cp: false },
        { x: 0, y: 40, z: -125, bank: 0, gap: false, cp: false },
        { x: 0, y: 45, z: -162, bank: 0, gap: true, cp: false },
        { x: 0, y: 41, z: -188, bank: 0, gap: false, cp: false },
        { x: 0, y: 32, z: -238, bank: 0, gap: false, cp: true },
        { x: 52, y: 38, z: -275, bank: 20, gap: false, cp: false },
        { x: 98, y: 44, z: -232, bank: 14, gap: false, cp: false },
        { x: 104, y: 49, z: -185, bank: 0, gap: true, cp: false },
        { x: 104, y: 45, z: -162, bank: 0, gap: false, cp: false },
        { x: 104, y: 36, z: -102, bank: 0, gap: false, cp: false },
      ],
    }),
  },
];

// ---- 2D Top-Down Track Preview SVG Generator ---------------------------------

export function renderTrackPreviewSVG(data, accentHex = '#ff6a2b') {
  const { points } = compileCustomPoints(data);
  if (!points || points.length < 2) return '';
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  const w = 180, h = 84, pad = 12;
  const spanX = Math.max(10, maxX - minX);
  const spanZ = Math.max(10, maxZ - minZ);
  const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanZ);
  const ox = (w - spanX * scale) * 0.5;
  const oy = (h - spanZ * scale) * 0.5;
  const map = (p) => [
    +(ox + (p.x - minX) * scale).toFixed(1),
    +(oy + (p.z - minZ) * scale).toFixed(1),
  ];

  // Build solid path segments split across jump gaps
  const paths = [];
  let cur = '';
  for (let i = 0; i < points.length; i++) {
    const [x, y] = map(points[i]);
    cur += cur ? ` L${x} ${y}` : `M${x} ${y}`;
    if (points[i].gap) {
      paths.push(cur);
      cur = '';
    }
  }
  if (cur) paths.push(cur);

  const [sx, sy] = map(points[0]);
  // Find finish checkpoint (last cp)
  let finPt = points[points.length - 1];
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].cp) { finPt = points[i]; break; }
  }
  const [fx, fy] = map(finPt);

  const dStr = paths.join(' ');
  return `<svg class='cm-preview' viewBox='0 0 ${w} ${h}' width='${w}' height='${h}' aria-hidden='true'>
    <path d='${dStr}' fill='none' stroke='rgba(0,0,0,0.45)' stroke-width='7' stroke-linecap='round' stroke-linejoin='round'/>
    <path d='${dStr}' fill='none' stroke='${accentHex}' stroke-width='3.5' stroke-linecap='round' stroke-linejoin='round'/>
    <circle cx='${sx}' cy='${sy}' r='4.2' fill='#5dff8a' stroke='#10131c' stroke-width='1.5'/>
    <rect x='${fx - 4}' y='${fy - 4}' width='8' height='8' rx='1.5' fill='#fff' stroke='#10131c' stroke-width='1.5'/>
  </svg>`;
}

// ---- Cloud + Local Storage Repository ----------------------------------------

const LOCAL_KEY = 'skyrush_custom_maps_v1';

function readLocalSlots() {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((m) => m && (m.slot === 1 || m.slot === 2)) : [];
  } catch {
    return [];
  }
}

function writeLocalSlots(list) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
  } catch {}
}

export const CustomMapStore = {
  published: [],
  mine: [],
  loaded: false,

  async refresh(q = '') {
    const local = readLocalSlots();
    if (SkyCloud.available) {
      try {
        const res = await api('/api/maps' + (q ? '?q=' + encodeURIComponent(q) : ''));
        this.published = res.maps || [];
        if (SkyCloud.user) {
          this.mine = res.mine || [];
        } else {
          this.mine = local;
        }
        this.loaded = true;
        return { maps: this.published, mine: this.mine, source: 'cloud' };
      } catch (err) {
        console.warn('[skyrush] custom maps fetch failed, falling back to local', err);
      }
    }
    this.mine = local;
    const ql = q.trim().toLowerCase();
    this.published = local.filter((m) => m.published && (!ql || m.name.toLowerCase().includes(ql)));
    this.loaded = true;
    return { maps: this.published, mine: this.mine, source: 'local' };
  },

  getMySlot(slot) {
    return this.mine.find((m) => Number(m.slot) === Number(slot)) || null;
  },

  async saveSlot({ slot, name, difficulty, published, verified, data }) {
    if (SkyCloud.available && SkyCloud.user) {
      const { map } = await api('/api/maps', {
        method: 'POST',
        body: { slot, name, difficulty, published, verified, data },
      });
      this._upsertMine(map);
      if (map.published) this._upsertPublished(map);
      else this.published = this.published.filter((m) => m.id !== map.id);
      return { map, source: 'cloud' };
    }

    // Local fallback (when signed out or offline static mode)
    const slots = readLocalSlots();
    const existing = slots.find((m) => Number(m.slot) === Number(slot));
    const now = new Date().toISOString();
    const map = {
      id: existing?.id || `cm_loc_${slot}_${Math.random().toString(36).slice(2, 8)}`,
      slot: Number(slot),
      author: SkyCloud.user?.username || 'Local Builder',
      authorId: SkyCloud.user?.id || 'local',
      name: name.trim(),
      difficulty,
      published: !!published,
      verified: !!verified,
      plays: existing?.plays || 0,
      data,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      localOnly: true,
    };
    const next = slots.filter((m) => Number(m.slot) !== Number(slot));
    next.push(map);
    next.sort((a, b) => a.slot - b.slot);
    writeLocalSlots(next);
    this._upsertMine(map);
    if (map.published) this._upsertPublished(map);
    else this.published = this.published.filter((m) => m.id !== map.id);
    return { map, source: 'local' };
  },

  async deleteSlot(slot) {
    if (SkyCloud.available && SkyCloud.user) {
      await api('/api/maps', { method: 'POST', body: { action: 'delete', slot } });
    } else {
      const next = readLocalSlots().filter((m) => Number(m.slot) !== Number(slot));
      writeLocalSlots(next);
    }
    const existing = this.getMySlot(slot);
    this.mine = this.mine.filter((m) => Number(m.slot) !== Number(slot));
    if (existing) this.published = this.published.filter((m) => m.id !== existing.id);
  },

  async setPublished(slot, published) {
    if (SkyCloud.available && SkyCloud.user) {
      const { map } = await api('/api/maps', { method: 'POST', body: { action: 'publish', slot, published } });
      this._upsertMine(map);
      if (map.published) this._upsertPublished(map);
      else this.published = this.published.filter((m) => m.id !== map.id);
      return map;
    }
    const cur = this.getMySlot(slot);
    if (!cur) throw new Error('Save your map first.');
    const res = await this.saveSlot({ ...cur, published });
    return res.map;
  },

  recordPlay(id) {
    if (!SkyCloud.available || !id || id.startsWith('cm_loc_')) return;
    api('/api/maps', { method: 'POST', body: { action: 'play', id } }).catch(() => {});
  },

  _upsertMine(map) {
    this.mine = this.mine.filter((m) => Number(m.slot) !== Number(map.slot));
    this.mine.push(map);
    this.mine.sort((a, b) => a.slot - b.slot);
  },

  _upsertPublished(map) {
    this.published = [map, ...this.published.filter((m) => m.id !== map.id)];
  },
};
