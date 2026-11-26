// Full 3D Interactive Map Builder for SkyRush ("David Hlopetki Simulator").
// Supports:
//  - 2 map slots per user (saved to Neon Postgres via /api/maps, or localStorage offline)
//  - Direct 3D spline manipulation: drag nodes (XZ stretch/move), drag green Y arrow
//    (elevation / hills / drops), drag magenta Bezier handles (bend & curve in 3D),
//    click/drag segment midpoints (De Casteljau insert + bend), Draw Track click-to-place
//  - One-click Track Piece Palette (straights, banked turns, hairpins, S-curves,
//    spirals, hill climbs, mega drops, rollers, jump gaps, checkpoints)
//  - Drag-and-drop 3D Props Palette (trees, palms, rocks, cacti, cabins, towers,
//    flags, arches, stunt rings, crystals) + optional full map decor (Africanium, etc.)
//  - Dedicated Custom Maps synth soundtrack, instant 60fps live 3D rebuild & Test Drive
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';
import { SkyCloud } from './cloud.js';
import {
  MAX_NODES, MIN_NODES, MAX_PROPS, MIN_Y, MAX_Y, MAX_COORD,
  THEME_PRESETS, DECOR_OPTIONS, PROP_CATALOG, PIECE_PALETTE, MAP_TEMPLATES,
  resolveTheme, resolveNodeHandles, evalBezier, splitSegmentNodes, compileCustomPoints,
  makeCustomTrackDef, appendPiece, createPropMesh, terrainHeightAt, CustomMapStore,
} from './custom-track.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round2 = (v) => Math.round(v * 100) / 100;
const clone = (o) => JSON.parse(JSON.stringify(o));
const hexStr = (n) => '#' + (Number(n || 0) & 0xffffff).toString(16).padStart(6, '0');
const parseHex = (s) => Number.parseInt(String(s || '#000000').replace('#', ''), 16) || 0;

// ---- State -------------------------------------------------------------------

let game = null;
let active = false;
let testing = false;

let slot = 1;
let mapId = null;
let mapName = 'My Sky Track';
let difficulty = 'Medium';
let published = false;
let verified = false;
let mapData = MAP_TEMPLATES[0].build();
let dirty = false;

let selectedIdx = 1;
let selectedPropIdx = -1; // >= 0 when a placed 3D prop is selected instead of a node
let tool = 'select'; // 'select' | 'draw'
let paletteTab = 'pieces'; // 'pieces' | 'props'
let inspectorTab = 'node'; // 'node' | 'map'
let history = [];
let histPos = -1;
const MAX_HIST = 50;

// Camera orbit state
const camTarget = new THREE.Vector3(0, 34, -55);
const camGoalTarget = new THREE.Vector3(0, 34, -55);
let camYaw = 0.65;
let camPitch = 0.58;
let camDist = 210;
let camGoalYaw = 0.65;
let camGoalPitch = 0.58;
let camGoalDist = 210;

// 3D Gizmo objects
let gizmoRoot = null;
let gridHelper = null;
let nodeGroup = null;
let midGroup = null;
let handleGroup = null;
let propGroup = null;
let propGhost = null;
let nodeMeshes = [];
let midMeshes = [];
let propMeshes = [];
let hoveredObj = null;

// Pointer drag state
const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
let drag = null;
const keysHeld = new Set();

// DOM references
let ui = null;
let testBanner = null;
let confirmDialog = null;
let confirmCallback = null;
let statusTimer = null;
const els = {};

// ---- Helpers -----------------------------------------------------------------

function syncSlider(input, displayEl, unit = '') {
  if (!input) return;
  input.style.setProperty('--attr-min', input.min || '0');
  input.style.setProperty('--attr-max', input.max || '100');
  input.style.setProperty('--control-value', input.value);
  const txt = `${input.value}${unit}`;
  input.setAttribute('aria-valuetext', txt);
  if (displayEl) displayEl.textContent = txt;
}

function wireToolbarRoving(bar) {
  if ('focusGroup' in HTMLElement.prototype) return;
  const getItems = () => Array.from(bar.querySelectorAll('button:not([hidden])'));
  const items0 = getItems();
  items0.forEach((b, i) => { b.tabIndex = i === 0 ? 0 : -1; });
  bar.addEventListener('focusin', (e) => {
    const items = getItems();
    if (items.includes(e.target)) {
      items.forEach((b) => { b.tabIndex = b === e.target ? 0 : -1; });
    }
  });
  bar.addEventListener('keydown', (e) => {
    const items = getItems();
    const idx = items.indexOf(document.activeElement);
    if (idx < 0) return;
    let next = -1;
    if (e.key === 'ArrowRight') next = (idx + 1) % items.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    if (next >= 0) {
      e.preventDefault();
      items[next].focus();
    }
  });
}

function announce(msg, isErr = false) {
  if (!els.status) return;
  els.status.textContent = msg;
  els.status.classList.toggle('err', isErr);
  els.status.classList.add('show');
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    if (els.status) els.status.classList.remove('show');
  }, 3200);
}

function getTrackCenterXZ() {
  const nodes = mapData.nodes || [];
  if (!nodes.length) return [0, 0];
  let sx = 0, sz = 0;
  for (const n of nodes) { sx += n.x; sz += n.z; }
  return [sx / nodes.length, sz / nodes.length];
}

function groundY(x, z) {
  const [cx, cz] = getTrackCenterXZ();
  return round2(terrainHeightAt(x, z, cx, cz) - 0.3);
}

// ---- History (Undo / Redo) ---------------------------------------------------

function pushHistory(label) {
  const snap = clone(mapData);
  history = history.slice(0, histPos + 1);
  history.push(snap);
  if (history.length > MAX_HIST) history.shift();
  histPos = history.length - 1;
  dirty = true;
  verified = false;
  updateHistoryButtons();
  if (label) announce(label);
}

function resetHistory() {
  history = [clone(mapData)];
  histPos = 0;
  updateHistoryButtons();
}

function undo() {
  if (histPos <= 0) return;
  histPos--;
  mapData = clone(history[histPos]);
  mapData.props ||= [];
  selectedIdx = clamp(selectedIdx, 0, mapData.nodes.length - 1);
  if (selectedPropIdx >= mapData.props.length) selectedPropIdx = -1;
  dirty = true;
  verified = false;
  rebuildTrack(false);
  updateUI();
  announce('Undid last change');
}

function redo() {
  if (histPos >= history.length - 1) return;
  histPos++;
  mapData = clone(history[histPos]);
  mapData.props ||= [];
  selectedIdx = clamp(selectedIdx, 0, mapData.nodes.length - 1);
  if (selectedPropIdx >= mapData.props.length) selectedPropIdx = -1;
  dirty = true;
  verified = false;
  rebuildTrack(false);
  updateUI();
  announce('Redid change');
}

function updateHistoryButtons() {
  if (!els.btnUndo || !els.btnRedo) return;
  els.btnUndo.setAttribute('aria-disabled', String(histPos <= 0));
  els.btnRedo.setAttribute('aria-disabled', String(histPos >= history.length - 1));
}

// ---- 3D Gizmos, Live Props & Track Rebuild -----------------------------------

function disposeGroup(g) {
  if (!g) return;
  g.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => m.dispose());
    }
  });
}

function ensureGizmoRoot() {
  if (gizmoRoot) return;
  gizmoRoot = new THREE.Group();
  gizmoRoot.name = 'builder-gizmos';

  gridHelper = new THREE.GridHelper(1100, 44, 0xffffff, 0xffffff);
  gridHelper.position.y = MIN_Y - 1.5;
  const gmats = Array.isArray(gridHelper.material) ? gridHelper.material : [gridHelper.material];
  gmats.forEach((m) => { m.transparent = true; m.opacity = 0.14; m.depthWrite = false; });
  gizmoRoot.add(gridHelper);

  nodeGroup = new THREE.Group();
  midGroup = new THREE.Group();
  handleGroup = new THREE.Group();
  propGroup = new THREE.Group();
  gizmoRoot.add(nodeGroup, midGroup, handleGroup, propGroup);
}

const NODE_GEO = new THREE.SphereGeometry(2.3, 16, 12);
const RING_GEO = new THREE.TorusGeometry(3.4, 0.35, 10, 28);
RING_GEO.rotateX(Math.PI / 2);
const PROP_RING_GEO = new THREE.TorusGeometry(5.5, 0.38, 10, 28);
PROP_RING_GEO.rotateX(Math.PI / 2);
const MID_GEO = new THREE.OctahedronGeometry(1.45, 0);
const HANDLE_GEO = new THREE.SphereGeometry(1.65, 14, 10);
const ARROW_CONE_GEO = new THREE.ConeGeometry(1.5, 3.6, 12);
const ARROW_STEM_GEO = new THREE.CylinderGeometry(0.32, 0.32, 5.2, 8);

function rebuildProps3D() {
  if (!propGroup || !active) return;
  disposeGroup(propGroup);
  propGroup.clear();
  propMeshes = [];

  const props = mapData.props || [];
  const theme = resolveTheme(mapData);

  for (let i = 0; i < props.length; i++) {
    const p = props[i];
    const obj = createPropMesh(p.type, theme.accent);
    obj.position.set(p.x, p.y, p.z);
    obj.rotation.y = p.rot || 0;
    obj.scale.setScalar(p.scale || 1);
    obj.traverse((child) => {
      if (child.isMesh) {
        child.userData = { kind: 'prop', propIdx: i };
        propMeshes.push(child);
      }
    });
    propGroup.add(obj);

    if (i === selectedPropIdx) {
      const ring = new THREE.Mesh(PROP_RING_GEO, new THREE.MeshBasicMaterial({ color: 0xffd23f }));
      ring.position.set(p.x, p.y + 0.6, p.z);
      ring.scale.setScalar(p.scale || 1);
      propGroup.add(ring);
    }
  }
}

function rebuildGizmos() {
  if (!gizmoRoot || !active) return;
  disposeGroup(nodeGroup);
  disposeGroup(midGroup);
  disposeGroup(handleGroup);
  nodeGroup.clear();
  midGroup.clear();
  handleGroup.clear();
  nodeMeshes = [];
  midMeshes = [];

  rebuildProps3D();

  const nodes = mapData.nodes;
  const { inHandles, outHandles } = resolveNodeHandles(nodes);

  // 1. Node spheres + vertical elevation drop-lines
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const isSel = selectedPropIdx < 0 && i === selectedIdx;
    const isStart = i === 0;
    const isFinish = i === nodes.length - 1;
    let color = 0x38d6ff;
    if (isStart) color = 0x4dff88;
    else if (isFinish) color = 0xff4c5b;
    else if (n.gap) color = 0xffa826;
    else if (n.cp) color = 0xffdf4d;

    const mat = new THREE.MeshBasicMaterial({ color });
    const mesh = new THREE.Mesh(NODE_GEO, mat);
    mesh.position.set(n.x, n.y + 2.2, n.z);
    mesh.scale.setScalar(isSel ? 1.25 : 1);
    mesh.userData = { kind: 'node', idx: i };
    nodeGroup.add(mesh);
    nodeMeshes.push(mesh);

    if (isSel) {
      const ring = new THREE.Mesh(RING_GEO, new THREE.MeshBasicMaterial({ color: 0xffffff }));
      ring.position.copy(mesh.position);
      nodeGroup.add(ring);
    }

    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(n.x, n.y, n.z),
      new THREE.Vector3(n.x, Math.min(MIN_Y - 1.5, n.y - 4), n.z),
    ]);
    const lineMat = new THREE.LineBasicMaterial({
      color: isSel ? 0xffffff : color,
      transparent: true,
      opacity: isSel ? 0.75 : 0.28,
    });
    nodeGroup.add(new THREE.Line(lineGeo, lineMat));
  }

  // 2. Mid-segment '+' bend-insert diamonds
  if (nodes.length < MAX_NODES) {
    const p0 = new THREE.Vector3();
    const p1 = new THREE.Vector3();
    const p2 = new THREE.Vector3();
    const p3 = new THREE.Vector3();
    const mid = new THREE.Vector3();
    for (let i = 0; i < nodes.length - 1; i++) {
      const a = nodes[i], b = nodes[i + 1];
      p0.set(a.x, a.y, a.z);
      p1.copy(p0).add(outHandles[i]);
      p3.set(b.x, b.y, b.z);
      p2.copy(p3).add(inHandles[i + 1]);
      evalBezier(p0, p1, p2, p3, 0.5, mid);

      const mMesh = new THREE.Mesh(
        MID_GEO,
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.72 }),
      );
      mMesh.position.set(mid.x, mid.y + 2.1, mid.z);
      mMesh.userData = { kind: 'mid', segIdx: i };
      midGroup.add(mMesh);
      midMeshes.push(mMesh);
    }
  }

  // 3a. Selected Prop vertical elevation arrow
  if (selectedPropIdx >= 0 && mapData.props?.[selectedPropIdx]) {
    const p = mapData.props[selectedPropIdx];
    const arrowGroup = new THREE.Group();
    const arrowMat = new THREE.MeshBasicMaterial({ color: 0x4dff88 });
    const stem = new THREE.Mesh(ARROW_STEM_GEO, arrowMat);
    stem.position.y = 4.6;
    stem.userData = { kind: 'propElev', propIdx: selectedPropIdx };
    const cone = new THREE.Mesh(ARROW_CONE_GEO, arrowMat);
    cone.position.y = 8.4;
    cone.userData = { kind: 'propElev', propIdx: selectedPropIdx };
    arrowGroup.add(stem, cone);
    arrowGroup.position.set(p.x, p.y + 12 * (p.scale || 1), p.z);
    handleGroup.add(arrowGroup);
    return;
  }

  // 3b. Selected Node's Elevation Y-Arrow & Bezier Bend Handles
  const sel = nodes[selectedIdx];
  if (sel) {
    const basePos = new THREE.Vector3(sel.x, sel.y + 2.2, sel.z);

    const arrowGroup = new THREE.Group();
    const arrowMat = new THREE.MeshBasicMaterial({ color: 0x4dff88 });
    const stem = new THREE.Mesh(ARROW_STEM_GEO, arrowMat);
    stem.position.y = 4.6;
    stem.userData = { kind: 'elev', idx: selectedIdx };
    const cone = new THREE.Mesh(ARROW_CONE_GEO, arrowMat);
    cone.position.y = 8.4;
    cone.userData = { kind: 'elev', idx: selectedIdx };
    arrowGroup.add(stem, cone);
    arrowGroup.position.copy(basePos);
    handleGroup.add(arrowGroup);

    if (selectedIdx < nodes.length - 1) {
      const outVec = outHandles[selectedIdx];
      const outPos = basePos.clone().add(outVec);
      const outHandleMesh = new THREE.Mesh(HANDLE_GEO, new THREE.MeshBasicMaterial({ color: 0xff4fd8 }));
      outHandleMesh.position.copy(outPos);
      outHandleMesh.userData = { kind: 'handle', side: 'out', idx: selectedIdx };
      handleGroup.add(outHandleMesh);

      const armGeo = new THREE.BufferGeometry().setFromPoints([basePos, outPos]);
      handleGroup.add(new THREE.Line(armGeo, new THREE.LineBasicMaterial({ color: 0xff82e4 })));
    }

    if (selectedIdx > 0) {
      const inVec = inHandles[selectedIdx];
      const inPos = basePos.clone().add(inVec);
      const inHandleMesh = new THREE.Mesh(HANDLE_GEO, new THREE.MeshBasicMaterial({ color: 0xff9442 }));
      inHandleMesh.position.copy(inPos);
      inHandleMesh.userData = { kind: 'handle', side: 'in', idx: selectedIdx };
      handleGroup.add(inHandleMesh);

      const armGeo = new THREE.BufferGeometry().setFromPoints([basePos, inPos]);
      handleGroup.add(new THREE.Line(armGeo, new THREE.LineBasicMaterial({ color: 0xffb778 })));
    }
  }
}

let lastStats = null;
function currentDef(includeProps = true) {
  return makeCustomTrackDef({
    id: mapId || `cm_draft_${slot}`,
    slot,
    name: mapName || 'Untitled Map',
    difficulty,
    published,
    verified,
    author: SkyCloud.user?.username || 'You',
    data: includeProps ? mapData : { ...mapData, props: [] },
  });
}

function rebuildTrack(fullEnv = false) {
  if (!game || !active) return;
  // While inside builder, propGroup renders interactive props so avoid duplicating them inside env
  const def = currentDef(false);
  lastStats = compileCustomPoints(mapData);
  if (fullEnv) {
    game.previewTrackDef(def);
  } else {
    game.refreshTrackMeshOnly(def);
  }
  rebuildGizmos();
  renderStats();
}

// ---- Camera Controls ---------------------------------------------------------

function frameTrack(topDown = false) {
  const nodes = mapData.nodes;
  if (!nodes.length) return;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x);
    minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y);
    minZ = Math.min(minZ, n.z); maxZ = Math.max(maxZ, n.z);
  }
  camGoalTarget.set((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
  const span = Math.max(120, Math.hypot(maxX - minX, maxZ - minZ));
  camGoalDist = clamp(span * (topDown ? 1.15 : 0.95), 95, 820);
  if (topDown) {
    camGoalPitch = 1.48;
  } else if (camGoalPitch > 1.35) {
    camGoalPitch = 0.58;
  }
}

function focusNode(idx) {
  const n = mapData.nodes[idx];
  if (!n) return;
  camGoalTarget.set(n.x, n.y, n.z);
  camGoalDist = clamp(camGoalDist, 75, 240);
}

// ---- Pointer & 3D Raycast Manipulation ---------------------------------------

function setPointer(e) {
  const r = game.canvas.getBoundingClientRect();
  pointerNDC.x = ((e.clientX - r.left) / r.width) * 2 - 1;
  pointerNDC.y = -((e.clientY - r.top) / r.height) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, game.camera);
}

function pickInteractive() {
  const targets = [];
  if (handleGroup) {
    handleGroup.traverse((o) => {
      if (o.isMesh && o.userData && o.userData.kind) targets.push(o);
    });
  }
  targets.push(...nodeMeshes, ...midMeshes, ...propMeshes);
  const hits = raycaster.intersectObjects(targets, false);
  return hits.length ? hits[0] : null;
}

function intersectPlaneY(y) {
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y);
  const pt = new THREE.Vector3();
  return raycaster.ray.intersectPlane(plane, pt) ? pt : null;
}

function intersectVerticalPlane(origin) {
  const camDir = new THREE.Vector3();
  game.camera.getWorldDirection(camDir);
  camDir.y = 0;
  if (camDir.lengthSq() < 1e-4) camDir.set(0, 0, -1);
  camDir.normalize();
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, origin);
  const pt = new THREE.Vector3();
  return raycaster.ray.intersectPlane(plane, pt) ? pt : null;
}

// ---- Drag-and-Drop Prop Spawning from Palette --------------------------------

function clearPropGhost() {
  if (propGhost && gizmoRoot) {
    gizmoRoot.remove(propGhost);
    disposeGroup(propGhost);
  }
  propGhost = null;
}

function startPalettePropDrag(propType, e) {
  if (!active || testing) return;
  mapData.props ||= [];
  if (mapData.props.length >= MAX_PROPS) {
    announce(`Max ${MAX_PROPS} decorations per map reached.`, true);
    return;
  }
  game.audio();
  const meta = PROP_CATALOG.find((p) => p.id === propType);
  const theme = resolveTheme(mapData);
  clearPropGhost();
  propGhost = createPropMesh(propType, theme.accent);
  propGhost.traverse((c) => {
    if (c.isMesh && c.material) {
      c.material = c.material.clone();
      c.material.transparent = true;
      c.material.opacity = 0.65;
    }
  });
  gizmoRoot.add(propGhost);
  drag = {
    type: 'dropProp',
    propType,
    lift: meta?.lift || 0,
    startX: e.clientX,
    startY: e.clientY,
    overCanvas: false,
    placedPos: null,
  };
}

function spawnPropAt(propType, x, y, z) {
  mapData.props ||= [];
  if (mapData.props.length >= MAX_PROPS) {
    announce(`Max ${MAX_PROPS} decorations reached`, true);
    return;
  }
  const prop = {
    type: propType,
    x: round2(clamp(x, -MAX_COORD, MAX_COORD)),
    y: round2(clamp(y, -15, 180)),
    z: round2(clamp(z, -MAX_COORD, MAX_COORD)),
    rot: 0,
    scale: 1,
  };
  mapData.props.push(prop);
  selectedPropIdx = mapData.props.length - 1;
  switchInspectorTab('node');
  game.beep(680, 0.06, 0.08);
  pushHistory(`Placed ${PROP_CATALOG.find((p) => p.id === propType)?.label || 'prop'}`);
  rebuildGizmos();
  updateUI();
}

function onPointerDown(e) {
  if (!active || testing) return;
  if (e.target !== game.canvas) return;
  game.audio();
  setPointer(e);

  // Right-click or Middle-click: always camera orbit / pan
  if (e.button === 2 || e.button === 1 || e.altKey) {
    drag = {
      type: e.button === 1 || e.shiftKey ? 'pan' : 'orbit',
      startX: e.clientX,
      startY: e.clientY,
      startYaw: camGoalYaw,
      startPitch: camGoalPitch,
      startTarget: camGoalTarget.clone(),
    };
    game.canvas.setPointerCapture(e.pointerId);
    return;
  }

  if (e.button !== 0) return;

  const hit = pickInteractive();
  if (hit) {
    const u = hit.object.userData;
    if (u.kind === 'propElev') {
      const p = mapData.props[u.propIdx];
      const origin = new THREE.Vector3(p.x, p.y, p.z);
      const startPt = intersectVerticalPlane(origin);
      drag = {
        type: 'propElev',
        propIdx: u.propIdx,
        origin,
        startHitY: startPt ? startPt.y : p.y,
        startPropY: p.y,
        moved: false,
      };
      game.canvas.setPointerCapture(e.pointerId);
      return;
    }

    if (u.kind === 'prop') {
      selectedPropIdx = u.propIdx;
      const p = mapData.props[u.propIdx];
      const origin = new THREE.Vector3(p.x, p.y, p.z);
      const startPt = e.shiftKey ? intersectVerticalPlane(origin) : intersectPlaneY(p.y);
      drag = {
        type: e.shiftKey ? 'propElev' : 'prop',
        propIdx: u.propIdx,
        origin,
        startPt: startPt || origin.clone(),
        startHitY: startPt ? startPt.y : p.y,
        startProp: { x: p.x, y: p.y, z: p.z },
        startPropY: p.y,
        wasFloating: Math.abs(p.y - groundY(p.x, p.z)) > 3,
        moved: false,
      };
      rebuildGizmos();
      updateInspectorNode();
      game.canvas.setPointerCapture(e.pointerId);
      return;
    }

    if (u.kind === 'elev') {
      selectedPropIdx = -1;
      const n = mapData.nodes[u.idx];
      const origin = new THREE.Vector3(n.x, n.y, n.z);
      const startPt = intersectVerticalPlane(origin);
      drag = {
        type: 'elev',
        idx: u.idx,
        origin,
        startHitY: startPt ? startPt.y : n.y,
        startNodeY: n.y,
        moved: false,
      };
      game.canvas.setPointerCapture(e.pointerId);
      return;
    }

    if (u.kind === 'handle') {
      selectedPropIdx = -1;
      const n = mapData.nodes[u.idx];
      const { inHandles, outHandles } = resolveNodeHandles(mapData.nodes);
      const hVec = u.side === 'out' ? outHandles[u.idx] : inHandles[u.idx];
      const worldH = new THREE.Vector3(n.x + hVec.x, n.y + hVec.y, n.z + hVec.z);
      const startPt = e.shiftKey ? intersectVerticalPlane(worldH) : intersectPlaneY(worldH.y);
      drag = {
        type: 'handle',
        side: u.side,
        idx: u.idx,
        vertical: !!e.shiftKey,
        origin: worldH,
        startPt: startPt || worldH.clone(),
        startVec: hVec.clone(),
        oppLen: (u.side === 'out' ? inHandles[u.idx] : outHandles[u.idx]).length(),
        moved: false,
      };
      game.canvas.setPointerCapture(e.pointerId);
      return;
    }

    if (u.kind === 'node') {
      selectedPropIdx = -1;
      selectedIdx = u.idx;
      const n = mapData.nodes[u.idx];
      const origin = new THREE.Vector3(n.x, n.y, n.z);
      const startPt = e.shiftKey ? intersectVerticalPlane(origin) : intersectPlaneY(n.y);
      drag = {
        type: e.shiftKey ? 'elev' : 'node',
        idx: u.idx,
        origin,
        startPt: startPt || origin.clone(),
        startHitY: startPt ? startPt.y : n.y,
        startNode: { x: n.x, y: n.y, z: n.z },
        startNodeY: n.y,
        moved: false,
      };
      rebuildGizmos();
      updateInspectorNode();
      game.canvas.setPointerCapture(e.pointerId);
      return;
    }

    if (u.kind === 'mid') {
      selectedPropIdx = -1;
      const next = splitSegmentNodes(mapData.nodes, u.segIdx);
      if (next) {
        mapData.nodes = next;
        selectedIdx = u.segIdx + 1;
        pushHistory('Inserted bend node');
        rebuildTrack(false);
        updateUI();
        const n = mapData.nodes[selectedIdx];
        const origin = new THREE.Vector3(n.x, n.y, n.z);
        const startPt = intersectPlaneY(n.y);
        drag = {
          type: 'node',
          idx: selectedIdx,
          origin,
          startPt: startPt || origin.clone(),
          startNode: { x: n.x, y: n.y, z: n.z },
          moved: false,
        };
        game.canvas.setPointerCapture(e.pointerId);
      }
      return;
    }
  }

  // Empty space click
  if (tool === 'draw') {
    selectedPropIdx = -1;
    const tip = mapData.nodes[mapData.nodes.length - 1];
    const pt = intersectPlaneY(tip ? tip.y : 34);
    if (pt && mapData.nodes.length < MAX_NODES) {
      const nx = round2(clamp(pt.x, -MAX_COORD, MAX_COORD));
      const nz = round2(clamp(pt.z, -MAX_COORD, MAX_COORD));
      const ny = tip ? tip.y : 34;
      if (!tip || Math.hypot(nx - tip.x, nz - tip.z) >= 12) {
        let autoBank = 0;
        if (mapData.nodes.length >= 2) {
          const pA = mapData.nodes[mapData.nodes.length - 2];
          const pB = tip;
          const v1x = pB.x - pA.x, v1z = pB.z - pA.z;
          const v2x = nx - pB.x, v2z = nz - pB.z;
          const cross = v1x * v2z - v1z * v2x;
          const dot = v1x * v2x + v1z * v2z;
          const ang = Math.atan2(cross, dot);
          autoBank = round2(clamp((ang * 180 / Math.PI) * 0.25, -20, 20));
          pB.bank = autoBank;
        }
        mapData.nodes.push({ x: nx, y: ny, z: nz, bank: round2(autoBank * 0.5), gap: false, cp: false });
        selectedIdx = mapData.nodes.length - 1;
        pushHistory('Added track node');
        game.beep(660, 0.06, 0.08);
        rebuildTrack(false);
        updateUI();
      }
    }
    return;
  }

  // Otherwise left-drag orbits camera smoothly
  drag = {
    type: 'orbit',
    startX: e.clientX,
    startY: e.clientY,
    startYaw: camGoalYaw,
    startPitch: camGoalPitch,
  };
  game.canvas.setPointerCapture(e.pointerId);
}

function onPointerMove(e) {
  if (!active || testing) return;

  if (!drag) {
    if (e.target !== game.canvas) return;
    setPointer(e);
    const hit = pickInteractive();
    const obj = hit ? hit.object : null;
    if (obj !== hoveredObj) {
      if (hoveredObj && hoveredObj.userData?.kind === 'mid') hoveredObj.scale.setScalar(1);
      hoveredObj = obj;
      if (hoveredObj && hoveredObj.userData?.kind === 'mid') hoveredObj.scale.setScalar(1.3);
    }
    if (!obj) {
      game.canvas.style.cursor = tool === 'draw' ? 'crosshair' : 'grab';
    } else if (obj.userData.kind === 'elev' || obj.userData.kind === 'propElev') {
      game.canvas.style.cursor = 'ns-resize';
    } else {
      game.canvas.style.cursor = 'move';
    }
    return;
  }

  // Dragging a new prop from the palette over the 3D scene
  if (drag.type === 'dropProp') {
    const movedDist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
    const under = document.elementFromPoint(e.clientX, e.clientY);
    drag.overCanvas = under === game.canvas && movedDist > 12;
    if (propGhost) {
      propGhost.visible = drag.overCanvas;
      if (drag.overCanvas) {
        setPointer(e);
        const planeY = drag.lift > 0 ? (mapData.nodes[selectedIdx]?.y || 34) : 2;
        const pt = intersectPlaneY(planeY);
        if (pt) {
          const px = round2(clamp(pt.x, -MAX_COORD, MAX_COORD));
          const pz = round2(clamp(pt.z, -MAX_COORD, MAX_COORD));
          const py = drag.lift > 0 ? round2(planeY - 4 + drag.lift * 0.4) : groundY(px, pz);
          propGhost.position.set(px, py, pz);
          drag.placedPos = { x: px, y: py, z: pz };
        }
      }
    }
    return;
  }

  if (drag.type === 'orbit') {
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    camGoalYaw = drag.startYaw - dx * 0.0065;
    camGoalPitch = clamp(drag.startPitch + dy * 0.006, 0.12, 1.52);
    return;
  }

  if (drag.type === 'pan') {
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const scale = camGoalDist * 0.0014;
    const right = new THREE.Vector3(Math.cos(camYaw), 0, -Math.sin(camYaw));
    const fwd = new THREE.Vector3(-Math.sin(camYaw), 0, -Math.cos(camYaw));
    camGoalTarget.copy(drag.startTarget)
      .addScaledVector(right, -dx * scale)
      .addScaledVector(fwd, dy * scale);
    return;
  }

  setPointer(e);

  if (drag.type === 'prop') {
    const pt = intersectPlaneY(drag.startProp.y);
    if (!pt) return;
    const p = mapData.props[drag.propIdx];
    const nx = round2(clamp(drag.startProp.x + (pt.x - drag.startPt.x), -MAX_COORD, MAX_COORD));
    const nz = round2(clamp(drag.startProp.z + (pt.z - drag.startPt.z), -MAX_COORD, MAX_COORD));
    if (nx !== p.x || nz !== p.z) {
      p.x = nx;
      p.z = nz;
      if (!drag.wasFloating) p.y = groundY(nx, nz);
      drag.moved = true;
      rebuildGizmos();
      updateInspectorNode();
    }
    return;
  }

  if (drag.type === 'propElev') {
    const pt = intersectVerticalPlane(drag.origin);
    if (!pt) return;
    const p = mapData.props[drag.propIdx];
    const ny = round2(clamp(drag.startPropY + (pt.y - drag.startHitY), -15, 180));
    if (ny !== p.y) {
      p.y = ny;
      drag.moved = true;
      rebuildGizmos();
      updateInspectorNode();
    }
    return;
  }

  if (drag.type === 'node') {
    const pt = intersectPlaneY(drag.startNode.y);
    if (!pt) return;
    const n = mapData.nodes[drag.idx];
    const nx = round2(clamp(drag.startNode.x + (pt.x - drag.startPt.x), -MAX_COORD, MAX_COORD));
    const nz = round2(clamp(drag.startNode.z + (pt.z - drag.startPt.z), -MAX_COORD, MAX_COORD));
    if (nx !== n.x || nz !== n.z) {
      n.x = nx;
      n.z = nz;
      drag.moved = true;
      rebuildTrack(false);
      updateInspectorNode();
    }
    return;
  }

  if (drag.type === 'elev') {
    const pt = intersectVerticalPlane(drag.origin);
    if (!pt) return;
    const n = mapData.nodes[drag.idx];
    const ny = round2(clamp(drag.startNodeY + (pt.y - drag.startHitY), MIN_Y, MAX_Y));
    if (ny !== n.y) {
      n.y = ny;
      drag.moved = true;
      rebuildTrack(false);
      updateInspectorNode();
    }
    return;
  }

  if (drag.type === 'handle') {
    const pt = drag.vertical ? intersectVerticalPlane(drag.origin) : intersectPlaneY(drag.origin.y);
    if (!pt) return;
    const n = mapData.nodes[drag.idx];
    const vec = drag.startVec.clone().add(pt.clone().sub(drag.startPt));
    vec.x = round2(clamp(vec.x, -160, 160));
    vec.y = round2(clamp(vec.y, -70, 70));
    vec.z = round2(clamp(vec.z, -160, 160));
    if (vec.length() < 3) vec.setLength(3);

    if (drag.side === 'out') {
      n.outX = vec.x; n.outY = vec.y; n.outZ = vec.z;
      if (!n.broken && drag.idx > 0) {
        const opp = vec.clone().normalize().multiplyScalar(-Math.max(5, drag.oppLen));
        n.inX = round2(opp.x); n.inY = round2(opp.y); n.inZ = round2(opp.z);
      }
    } else {
      n.inX = vec.x; n.inY = vec.y; n.inZ = vec.z;
      if (!n.broken && drag.idx < mapData.nodes.length - 1) {
        const opp = vec.clone().normalize().multiplyScalar(-Math.max(5, drag.oppLen));
        n.outX = round2(opp.x); n.outY = round2(opp.y); n.outZ = round2(opp.z);
      }
    }
    drag.moved = true;
    rebuildTrack(false);
    updateInspectorNode();
  }
}

function onPointerUp(e) {
  if (!drag) return;
  if (drag.type === 'dropProp') {
    clearPropGhost();
    if (drag.overCanvas && drag.placedPos) {
      spawnPropAt(drag.propType, drag.placedPos.x, drag.placedPos.y, drag.placedPos.z);
    } else if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) <= 12) {
      // Quick click on a prop button spawns it near camera focus!
      const px = camTarget.x + (Math.random() - 0.5) * 28;
      const pz = camTarget.z + (Math.random() - 0.5) * 28;
      const py = drag.lift > 0 ? (mapData.nodes[selectedIdx]?.y || 34) : groundY(px, pz);
      spawnPropAt(drag.propType, px, py, pz);
    }
    drag = null;
    return;
  }

  if (drag.moved) {
    if (drag.type === 'handle') pushHistory('Bent track curve');
    else if (drag.type === 'elev') pushHistory('Adjusted elevation');
    else if (drag.type === 'node') pushHistory('Moved node');
    else if (drag.type === 'prop' || drag.type === 'propElev') pushHistory('Moved decoration');
  }
  drag = null;
  try { game.canvas.releasePointerCapture(e.pointerId); } catch {}
}

function onWheel(e) {
  if (!active || testing) return;
  if (e.target !== game.canvas) return;
  e.preventDefault();
  const factor = e.deltaY > 0 ? 1.1 : 0.91;
  camGoalDist = clamp(camGoalDist * factor, 42, 860);
}

function onContextMenu(e) {
  if (active && !testing && e.target === game.canvas) e.preventDefault();
}

// ---- Keyboard Shortcuts ------------------------------------------------------

function onKeyDown(e) {
  if (!active || testing) return;
  const tag = document.activeElement?.tagName;
  if (confirmDialog?.open) return;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
    e.stopPropagation();
    return;
  }
  e.stopPropagation();

  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.code === 'KeyZ') {
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
    return;
  }
  if (mod && e.code === 'KeyY') { e.preventDefault(); redo(); return; }
  if (mod && e.code === 'KeyS') { e.preventDefault(); saveMap(published); return; }
  if (e.code === 'KeyF') { frameTrack(false); return; }
  if (e.code === 'KeyT') { frameTrack(camGoalPitch < 1.2); return; }
  if (e.code === 'Digit1') { setTool('select'); return; }
  if (e.code === 'Digit2') { setTool('draw'); return; }
  if (e.code === 'Delete' || e.code === 'Backspace') {
    e.preventDefault();
    if (selectedPropIdx >= 0) deleteSelectedProp();
    else deleteSelectedNode();
    return;
  }
  if (e.code === 'BracketLeft') { selectedPropIdx = -1; selectNode(selectedIdx - 1); return; }
  if (e.code === 'BracketRight') { selectedPropIdx = -1; selectNode(selectedIdx + 1); return; }
  if (e.code === 'KeyQ' || e.code === 'KeyE') {
    const dy = e.code === 'KeyE' ? 2 : -2;
    if (selectedPropIdx >= 0 && mapData.props?.[selectedPropIdx]) {
      const p = mapData.props[selectedPropIdx];
      p.y = round2(clamp(p.y + dy, -15, 180));
      rebuildGizmos();
      updateInspectorNode();
      pushHistory('Adjusted prop height');
    } else if (mapData.nodes[selectedIdx]) {
      const n = mapData.nodes[selectedIdx];
      n.y = round2(clamp(n.y + dy, MIN_Y, MAX_Y));
      rebuildTrack(false);
      updateInspectorNode();
      pushHistory('Adjusted elevation');
    }
    return;
  }
  if (e.code === 'Escape') { requestExit(); return; }

  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
    keysHeld.add(e.code);
  }
}

function onKeyUp(e) {
  keysHeld.delete(e.code);
}

// ---- Node, Curve & Prop Actions ----------------------------------------------

function selectNode(idx) {
  selectedPropIdx = -1;
  selectedIdx = clamp(idx, 0, mapData.nodes.length - 1);
  rebuildGizmos();
  updateInspectorNode();
}

function setTool(t) {
  tool = t;
  els.toolSelect?.setAttribute('aria-pressed', String(t === 'select'));
  els.toolDraw?.setAttribute('aria-pressed', String(t === 'draw'));
  if (game?.canvas) game.canvas.style.cursor = t === 'draw' ? 'crosshair' : 'grab';
  announce(t === 'draw' ? 'Draw mode: click anywhere to extend track' : 'Select & Bend mode: drag nodes, pink handles, or props');
}

function deleteSelectedNode() {
  if (mapData.nodes.length <= MIN_NODES) {
    announce(`Need at least ${MIN_NODES} nodes`, true);
    return;
  }
  mapData.nodes.splice(selectedIdx, 1);
  selectedIdx = clamp(selectedIdx, 0, mapData.nodes.length - 1);
  mapData.nodes[0].gap = false;
  mapData.nodes[0].cp = false;
  pushHistory('Deleted node');
  rebuildTrack(false);
  updateUI();
}

function deleteSelectedProp() {
  if (selectedPropIdx < 0 || !mapData.props?.[selectedPropIdx]) return;
  mapData.props.splice(selectedPropIdx, 1);
  selectedPropIdx = -1;
  pushHistory('Deleted decoration');
  rebuildGizmos();
  updateUI();
}

function duplicateSelectedProp() {
  if (selectedPropIdx < 0 || !mapData.props?.[selectedPropIdx]) return;
  if (mapData.props.length >= MAX_PROPS) {
    announce(`Max ${MAX_PROPS} decorations reached`, true);
    return;
  }
  const src = mapData.props[selectedPropIdx];
  const copy = { ...src, x: round2(clamp(src.x + 14, -MAX_COORD, MAX_COORD)), z: round2(clamp(src.z + 10, -MAX_COORD, MAX_COORD)) };
  mapData.props.push(copy);
  selectedPropIdx = mapData.props.length - 1;
  pushHistory('Duplicated decoration');
  rebuildGizmos();
  updateUI();
}

function insertNodeAfterSelected() {
  selectedPropIdx = -1;
  const seg = Math.min(selectedIdx, mapData.nodes.length - 2);
  const next = splitSegmentNodes(mapData.nodes, seg);
  if (!next) {
    announce(`Max ${MAX_NODES} nodes reached`, true);
    return;
  }
  mapData.nodes = next;
  selectedIdx = seg + 1;
  pushHistory('Inserted bend node');
  rebuildTrack(false);
  updateUI();
}

function autoSmoothSelected() {
  const n = mapData.nodes[selectedIdx];
  if (!n) return;
  delete n.inX; delete n.inY; delete n.inZ;
  delete n.outX; delete n.outY; delete n.outZ;
  delete n.broken;
  pushHistory('Reset curve to auto-smooth');
  rebuildTrack(false);
  updateInspectorNode();
}

function applyPiece(pieceId) {
  selectedPropIdx = -1;
  const next = appendPiece(mapData.nodes, pieceId);
  if (!next) {
    announce(`Max ${MAX_NODES} nodes reached`, true);
    return;
  }
  mapData.nodes = next;
  selectedIdx = mapData.nodes.length - 1;
  game.beep(740, 0.06, 0.08);
  pushHistory(`Added ${PIECE_PALETTE.find((p) => p.id === pieceId)?.label || 'piece'}`);
  rebuildTrack(false);
  focusNode(selectedIdx);
  updateUI();
}

function getNodeCurveMetrics(idx) {
  const nodes = mapData.nodes;
  const n = nodes[idx];
  if (!n) return { stretch: 1, bend: 0, pitch: 0 };
  const autoNodes = nodes.map((item, i) => (i === idx ? { x: item.x, y: item.y, z: item.z } : item));
  const auto = resolveNodeHandles(autoNodes);
  const cur = resolveNodeHandles(nodes);

  const isLast = idx === nodes.length - 1;
  const autoV = isLast ? auto.inHandles[idx].clone().negate() : auto.outHandles[idx];
  const curV = isLast ? cur.inHandles[idx].clone().negate() : cur.outHandles[idx];

  const autoLen = Math.max(1, autoV.length());
  const stretch = clamp(curV.length() / autoLen, 0.2, 2.2);

  const autoYaw = Math.atan2(autoV.x, -autoV.z);
  const curYaw = Math.atan2(curV.x, -curV.z);
  let dyaw = ((curYaw - autoYaw) * 180) / Math.PI;
  while (dyaw > 180) dyaw -= 360;
  while (dyaw < -180) dyaw += 360;

  const curHoriz = Math.max(0.01, Math.hypot(curV.x, curV.z));
  const pitch = clamp((Math.atan2(curV.y, curHoriz) * 180) / Math.PI, -35, 35);

  return {
    stretch: Math.round(stretch * 20) / 20,
    bend: Math.round(clamp(dyaw, -75, 75)),
    pitch: Math.round(pitch),
  };
}

function applyCurveSliders(stretch, bendDeg, pitchDeg) {
  const nodes = mapData.nodes;
  const idx = selectedIdx;
  const n = nodes[idx];
  if (!n) return;

  const autoNodes = nodes.map((item, i) => (i === idx ? { x: item.x, y: item.y, z: item.z } : item));
  const auto = resolveNodeHandles(autoNodes);
  const isLast = idx === nodes.length - 1;
  const baseOut = isLast ? auto.inHandles[idx].clone().negate() : auto.outHandles[idx];
  const baseIn = auto.inHandles[idx];

  const baseYaw = Math.atan2(baseOut.x, -baseOut.z);
  const yaw = baseYaw + (bendDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;
  const dir = new THREE.Vector3(
    Math.sin(yaw) * Math.cos(pitch),
    Math.sin(pitch),
    -Math.cos(yaw) * Math.cos(pitch),
  );

  const outLen = Math.max(4, baseOut.length() * stretch);
  const inLen = Math.max(4, baseIn.length() * stretch);

  if (idx < nodes.length - 1) {
    n.outX = round2(dir.x * outLen);
    n.outY = round2(dir.y * outLen);
    n.outZ = round2(dir.z * outLen);
  }
  if (idx > 0) {
    n.inX = round2(-dir.x * inLen);
    n.inY = round2(-dir.y * inLen);
    n.inZ = round2(-dir.z * inLen);
  }
  rebuildTrack(false);
}

// ---- Slot Loading, Saving, Publishing, Deleting ------------------------------

function loadSlotIntoEditor(slotNum) {
  slot = slotNum;
  const existing = CustomMapStore.getMySlot(slot);
  if (existing) {
    mapId = existing.id;
    mapName = existing.name;
    difficulty = existing.difficulty || 'Medium';
    published = !!existing.published;
    verified = !!existing.verified;
    mapData = clone(existing.data);
    mapData.props ||= [];
    mapData.music = 'custom';
  } else {
    mapId = null;
    mapName = `Sky Track #${slot}`;
    difficulty = 'Medium';
    published = false;
    verified = false;
    mapData = MAP_TEMPLATES[0].build();
  }
  selectedIdx = Math.min(1, mapData.nodes.length - 1);
  selectedPropIdx = -1;
  dirty = false;
  resetHistory();
  rebuildTrack(true);
  frameTrack(false);
  updateUI();
}

async function saveMap(wantPublish) {
  const cleanName = (mapName || '').trim().replace(/\s+/g, ' ');
  if (cleanName.length < 2 || cleanName.length > 36) {
    announce('Map name must be 2–36 characters.', true);
    switchInspectorTab('map');
    els.mapName?.focus();
    return;
  }
  if (mapData.nodes.length < MIN_NODES) {
    announce(`Add at least ${MIN_NODES} track nodes first.`, true);
    return;
  }

  if (wantPublish && SkyCloud.available && !SkyCloud.user) {
    showConfirm({
      title: 'Sign in to publish globally?',
      body: 'Sign in so everyone can race your map in Custom Maps and compete on its leaderboard — or save it locally on this device for now.',
      confirmLabel: 'SIGN IN',
      cancelLabel: 'SAVE LOCALLY',
      onConfirm: () => SkyCloud.openAuth(),
      onCancel: () => performSave(cleanName, true),
    });
    return;
  }

  await performSave(cleanName, wantPublish);
}

async function performSave(cleanName, wantPublish) {
  setBusy(true);
  try {
    const payload = { ...mapData, music: 'custom', props: mapData.props || [] };
    const { map, source } = await CustomMapStore.saveSlot({
      slot,
      name: cleanName,
      difficulty,
      published: wantPublish,
      verified,
      data: payload,
    });
    mapId = map.id;
    mapName = map.name;
    published = !!map.published;
    dirty = false;
    game.beep(wantPublish ? 980 : 720, 0.14, 0.12);
    announce(
      wantPublish
        ? source === 'cloud'
          ? `Published "${map.name}" to Custom Maps!`
          : `Published "${map.name}" locally in Custom Maps!`
        : `Saved draft "${map.name}" to Slot ${slot}`,
    );
    updateUI();
    window.dispatchEvent(new CustomEvent('skyrush:custommaps'));
  } catch (err) {
    announce(err.message || 'Could not save map.', true);
  } finally {
    setBusy(false);
  }
}

async function toggleUnpublish() {
  setBusy(true);
  try {
    await CustomMapStore.setPublished(slot, false);
    published = false;
    announce(`Unpublished Slot ${slot} (saved as draft)`);
    updateUI();
    window.dispatchEvent(new CustomEvent('skyrush:custommaps'));
  } catch (err) {
    announce(err.message || 'Could not unpublish map.', true);
  } finally {
    setBusy(false);
  }
}

function confirmDeleteSlot() {
  const existing = CustomMapStore.getMySlot(slot);
  if (!existing) {
    announce(`Slot ${slot} is already empty.`);
    return;
  }
  showConfirm({
    title: `Delete "${existing.name}"?`,
    body: `This permanently deletes Slot ${slot}${existing.published ? ' and removes it from Custom Maps' : ''}.`,
    confirmLabel: 'DELETE MAP',
    cancelLabel: 'CANCEL',
    danger: true,
    onConfirm: async () => {
      setBusy(true);
      try {
        await CustomMapStore.deleteSlot(slot);
        loadSlotIntoEditor(slot);
        announce(`Deleted Slot ${slot}`);
        window.dispatchEvent(new CustomEvent('skyrush:custommaps'));
      } catch (err) {
        announce(err.message || 'Could not delete map.', true);
      } finally {
        setBusy(false);
      }
    },
  });
}

function setBusy(b) {
  if (els.btnSave) els.btnSave.setAttribute('aria-disabled', String(b));
  if (els.btnPublish) els.btnPublish.setAttribute('aria-disabled', String(b));
}

// ---- Test Drive Flow ---------------------------------------------------------

function startTestDrive() {
  if (mapData.nodes.length < MIN_NODES) {
    announce(`Need at least ${MIN_NODES} nodes to test drive.`, true);
    return;
  }
  testing = true;
  document.body.classList.remove('in-builder');
  ui.classList.add('hidden');
  if (gizmoRoot) gizmoRoot.visible = false;
  testBanner.classList.remove('hidden');
  // Include user's placed props in the real playable test drive!
  game.startTestDrive(currentDef(true), () => returnFromTestDrive());
}

function returnFromTestDrive() {
  if (!testing) return;
  testing = false;
  document.body.classList.add('in-builder');
  testBanner.classList.add('hidden');
  ui.classList.remove('hidden');
  if (gizmoRoot) gizmoRoot.visible = true;
  game.enterMode();
  rebuildTrack(true);
  updateUI();
}

// ---- Native <dialog> Confirmation Modal --------------------------------------

function showConfirm({ title, body, confirmLabel, cancelLabel = 'CANCEL', danger = false, onConfirm, onCancel }) {
  els.dlgTitle.textContent = title;
  els.dlgBody.textContent = body;
  els.dlgConfirm.textContent = confirmLabel;
  els.dlgConfirm.className = danger ? 'btn danger' : 'btn primary';
  els.dlgCancel.textContent = cancelLabel;
  confirmCallback = { onConfirm, onCancel };
  confirmDialog.returnValue = '';
  confirmDialog.showModal();
  els.dlgCancel.focus();
}

// ---- Build Studio DOM --------------------------------------------------------

function buildUI() {
  ui = document.createElement('div');
  ui.id = 'builder-ui';
  ui.className = 'hidden';
  ui.innerHTML = `
    <div class='mb-topbar' role='toolbar' focusgroup='toolbar wrap' aria-label='Map builder tools' data-mb='toolbar'>
      <div class='mb-brand'>🛠 MAP BUILDER</div>
      <div role='group' aria-label='Tools' class='mb-group'>
        <button type='button' class='mb-tbtn' data-mb='toolSelect' aria-pressed='true' title='Select, stretch & bend nodes (1)'>✦ Select &amp; Bend</button>
        <button type='button' class='mb-tbtn' data-mb='toolDraw' aria-pressed='false' title='Click world to draw track nodes (2)'>✎ Draw Track</button>
      </div>
      <span role='separator' aria-orientation='vertical' class='mb-sep'></span>
      <div role='group' aria-label='History' class='mb-group'>
        <button type='button' class='mb-tbtn' data-mb='btnUndo' aria-disabled='true' aria-label='Undo' title='Undo (Ctrl+Z)'>↶</button>
        <button type='button' class='mb-tbtn' data-mb='btnRedo' aria-disabled='true' aria-label='Redo' title='Redo (Ctrl+Y)'>↷</button>
      </div>
      <span role='separator' aria-orientation='vertical' class='mb-sep'></span>
      <div role='group' aria-label='Camera' class='mb-group'>
        <button type='button' class='mb-tbtn' data-mb='cam3d' title='3D Orbit View'>3D</button>
        <button type='button' class='mb-tbtn' data-mb='camTop' title='Top-Down Plan View (T)'>Top</button>
        <button type='button' class='mb-tbtn' data-mb='camFit' title='Fit Whole Track (F)'>Fit</button>
        <button type='button' class='mb-tbtn' data-mb='camTip' title='Focus Track Tip'>Tip</button>
      </div>
      <div class='mb-telemetry' data-mb='stats'>0m</div>
      <div role='group' aria-label='Publish actions' class='mb-group mb-actions'>
        <button type='button' class='mb-tbtn mb-test' data-mb='btnTest' title='Drive your map now'>▶ TEST</button>
        <button type='button' class='mb-tbtn' data-mb='btnSave' title='Save draft (Ctrl+S)'>SAVE</button>
        <button type='button' class='mb-tbtn mb-pub' data-mb='btnPublish' title='Publish to Custom Maps'>PUBLISH</button>
        <button type='button' class='mb-tbtn mb-exit' data-mb='btnExit' title='Exit to Menu (Esc)'>✕</button>
      </div>
    </div>

    <div class='mb-workspace'>
    <aside class='mb-palette' aria-label='Track pieces and decorations'>
      <div class='mb-sec-head'>
        <div class='mb-pal-tabs' role='tablist' focusgroup='tablist nomemory' aria-label='Palette mode'>
          <button type='button' role='tab' id='mb-pal-pieces' aria-selected='true' focusgroupstart data-mb='tabPieces'>TRACK</button>
          <button type='button' role='tab' id='mb-pal-props' aria-selected='false' data-mb='tabProps'>DECOR</button>
        </div>
        <button type='button' class='mb-mini-btn' data-mb='togglePalette' aria-label='Collapse palette'>−</button>
      </div>
      <div role='tabpanel' aria-labelledby='mb-pal-pieces' data-mb='panelPieces'>
        <div class='mb-piece-grid' data-mb='pieceGrid'>
          ${PIECE_PALETTE.map((p) => `
            <button type='button' class='mb-piece' data-piece='${p.id}' title='${esc(p.hint)}'>
              <span class='mb-piece-ico' aria-hidden='true'>${p.icon}</span>
              <span class='mb-piece-lbl'>${esc(p.label)}</span>
            </button>`).join('')}
        </div>
      </div>
      <div role='tabpanel' aria-labelledby='mb-pal-props' data-mb='panelProps' hidden>
        <div class='mb-prop-hint'>Drag &amp; drop onto the 3D map (or click to place)</div>
        <div class='mb-piece-grid' data-mb='propGrid'>
          ${PROP_CATALOG.map((p) => `
            <button type='button' class='mb-piece mb-prop-tile' data-prop='${p.id}' title='${esc(p.hint)}'>
              <span class='mb-piece-ico' aria-hidden='true'>${p.icon}</span>
              <span class='mb-piece-lbl'>${esc(p.label)}</span>
            </button>`).join('')}
        </div>
      </div>
      <div class='mb-tips' data-mb='palTips'>
        <b>Drag spheres</b> stretch track · <b>Drag pink orbs</b> bend curve · <b>Green arrow</b> lift/drop · <b>White ♦</b> insert bend
      </div>
    </aside>

    <aside class='mb-inspector' aria-label='Track inspector'>
      <div class='mb-tabs' role='tablist' focusgroup='tablist nomemory' aria-label='Inspector sections'>
        <button type='button' role='tab' id='mb-tab-node' aria-selected='true' focusgroupstart data-mb='tabNode'>SELECTION</button>
        <button type='button' role='tab' id='mb-tab-map' aria-selected='false' data-mb='tabMap'>MAP &amp; SLOTS</button>
      </div>

      <div role='tabpanel' aria-labelledby='mb-tab-node' data-mb='panelNode'>
        <div class='mb-panel-inner' data-mb='nodeControls'>
          <div class='mb-node-nav'>
            <button type='button' class='mb-mini-btn' data-mb='prevNode' aria-label='Previous node'>◀</button>
            <span class='mb-node-title' data-mb='nodeTitle'>Node 1 / 4</span>
            <button type='button' class='mb-mini-btn' data-mb='nextNode' aria-label='Next node'>▶</button>
          </div>

          <div class='mb-field'>
            <div class='mb-field-top'><label for='mb-elev'>Elevation (Drop / Climb)</label><span class='mb-val' data-mb='valElev'>34m</span></div>
            <input type='range' id='mb-elev' class='mb-slider' min='${MIN_Y}' max='${MAX_Y}' step='1' value='34' data-mb='slElev'>
          </div>

          <div class='mb-field'>
            <div class='mb-field-top'><label for='mb-bank'>Banking / Tilt</label><span class='mb-val' data-mb='valBank'>0°</span></div>
            <input type='range' id='mb-bank' class='mb-slider' min='-42' max='42' step='1' value='0' data-mb='slBank'>
          </div>

          <div class='mb-field'>
            <div class='mb-field-top'><label for='mb-stretch'>Curve Stretch</label><span class='mb-val' data-mb='valStretch'>1.0×</span></div>
            <input type='range' id='mb-stretch' class='mb-slider' min='0.2' max='2.2' step='0.05' value='1' data-mb='slStretch'>
          </div>

          <div class='mb-field'>
            <div class='mb-field-top'><label for='mb-bend'>Curve Bend Angle</label><span class='mb-val' data-mb='valBend'>0°</span></div>
            <input type='range' id='mb-bend' class='mb-slider' min='-75' max='75' step='1' value='0' data-mb='slBend'>
          </div>

          <div class='mb-field'>
            <div class='mb-field-top'><label for='mb-pitch'>Ramp / Drop Pitch</label><span class='mb-val' data-mb='valPitch'>0°</span></div>
            <input type='range' id='mb-pitch' class='mb-slider' min='-35' max='35' step='1' value='0' data-mb='slPitch'>
          </div>

          <div class='mb-toggles'>
            <label class='mb-check'><input type='checkbox' data-mb='chkCp'><span>Checkpoint Gate</span></label>
            <label class='mb-check'><input type='checkbox' data-mb='chkGap'><span>Jump Gap After Node</span></label>
            <label class='mb-check'><input type='checkbox' data-mb='chkBroken'><span>Free Independent Handles</span></label>
          </div>

          <div class='mb-btn-row'>
            <button type='button' class='mb-subbtn' data-mb='btnInsert'>+ Insert After</button>
            <button type='button' class='mb-subbtn' data-mb='btnSmooth'>Auto-Smooth</button>
          </div>
          <button type='button' class='mb-subbtn mb-danger-btn' data-mb='btnDelNode'>Delete Selected Node</button>
          <div class='mb-warn' data-mb='warnings'></div>
        </div>

        <div class='mb-panel-inner hidden' data-mb='propControls'>
          <div class='mb-node-nav'>
            <span class='mb-node-title' data-mb='propTitle'>Decoration</span>
            <button type='button' class='mb-mini-btn' data-mb='backToNode' title='Back to track node'>Track</button>
          </div>

          <div class='mb-field'>
            <div class='mb-field-top'><label for='mb-prop-y'>Height (Y)</label><span class='mb-val' data-mb='valPropY'>0m</span></div>
            <input type='range' id='mb-prop-y' class='mb-slider' min='-10' max='160' step='1' value='0' data-mb='slPropY'>
          </div>

          <div class='mb-field'>
            <div class='mb-field-top'><label for='mb-prop-rot'>Rotation</label><span class='mb-val' data-mb='valPropRot'>0°</span></div>
            <input type='range' id='mb-prop-rot' class='mb-slider' min='0' max='360' step='5' value='0' data-mb='slPropRot'>
          </div>

          <div class='mb-field'>
            <div class='mb-field-top'><label for='mb-prop-scale'>Size / Scale</label><span class='mb-val' data-mb='valPropScale'>1.0×</span></div>
            <input type='range' id='mb-prop-scale' class='mb-slider' min='0.5' max='3.0' step='0.1' value='1' data-mb='slPropScale'>
          </div>

          <div class='mb-btn-row'>
            <button type='button' class='mb-subbtn' data-mb='btnPropGround'>Snap to Ground</button>
            <button type='button' class='mb-subbtn' data-mb='btnPropDup'>Duplicate</button>
          </div>
          <button type='button' class='mb-subbtn mb-danger-btn' data-mb='btnDelProp'>Delete Decoration</button>
        </div>
      </div>

      <div role='tabpanel' aria-labelledby='mb-tab-map' data-mb='panelMap' hidden>
        <div class='mb-panel-inner'>
          <div class='mb-slots' data-mb='slots'>
            <button type='button' class='mb-slot' data-slot='1'><b>Slot 1</b><small data-mb='slot1Sub'>Empty</small></button>
            <button type='button' class='mb-slot' data-slot='2'><b>Slot 2</b><small data-mb='slot2Sub'>Empty</small></button>
          </div>

          <label class='mb-input-lbl'>
            <span>Map Name</span>
            <input type='text' maxlength='36' placeholder='Enter map name…' data-mb='mapName'>
          </label>

          <div class='mb-two-col'>
            <label class='mb-input-lbl'>
              <span>Difficulty</span>
              <select data-mb='difficulty'>
                <option value='Easy'>Easy</option>
                <option value='Medium'>Medium</option>
                <option value='Hard'>Hard</option>
                <option value='Extreme'>Extreme</option>
              </select>
            </label>
            <label class='mb-input-lbl'>
              <span>World Theme</span>
              <select data-mb='theme'>
                ${THEME_PRESETS.map((t) => `<option value='${t.id}'>${esc(t.label)}</option>`).join('')}
                <option value='custom'>Custom Colors…</option>
              </select>
            </label>
          </div>

          <div class='mb-field'>
            <div class='mb-field-top'><label for='mb-width'>Track Width</label><span class='mb-val' data-mb='valWidth'>14m</span></div>
            <input type='range' id='mb-width' class='mb-slider' min='8' max='20' step='0.5' value='14' data-mb='slWidth'>
          </div>

          <label class='mb-input-lbl'>
            <span>Optional Map Decor (e.g. Africanium)</span>
            <select data-mb='decor'>
              ${DECOR_OPTIONS.map((d) => `<option value='${d.id}'>${esc(d.label)}</option>`).join('')}
            </select>
          </label>

          <div class='mb-colors hidden' data-mb='customColors'>
            <label><span>Sky Top</span><input type='color' data-mb='colSkyTop' value='#4f9eff'></label>
            <label><span>Sky Low</span><input type='color' data-mb='colSkyBot' value='#d8f0ff'></label>
            <label><span>Ground</span><input type='color' data-mb='colGround' value='#7cc45c'></label>
            <label><span>Road</span><input type='color' data-mb='colRoad' value='#3d4150'></label>
            <label><span>Accent</span><input type='color' data-mb='colAccent' value='#ff6a2b'></label>
          </div>

          <div class='mb-template-row'>
            <select data-mb='templateSel' aria-label='Starter template'>
              ${MAP_TEMPLATES.map((t) => `<option value='${t.id}'>${esc(t.label)} — ${esc(t.desc)}</option>`).join('')}
            </select>
            <button type='button' class='mb-subbtn' data-mb='btnTemplate'>Load</button>
          </div>

          <div class='mb-btn-row' style='margin-top:8px'>
            <button type='button' class='mb-subbtn' data-mb='btnUnpub'>Unpublish</button>
            <button type='button' class='mb-subbtn mb-danger-btn' data-mb='btnDelSlot'>Delete Slot</button>
          </div>
          <div class='mb-cloud-note' data-mb='cloudNote'></div>
        </div>
      </div>
    </aside>
    </div>

    <p role='status' class='mb-status' data-mb='status'></p>
  `;
  document.body.appendChild(ui);

  testBanner = document.createElement('div');
  testBanner.id = 'builder-test-bar';
  testBanner.className = 'hidden';
  testBanner.innerHTML = `<button type='button' class='btn primary' data-mb='btnBackBuilder'>← BACK TO BUILDER</button>`;
  document.body.appendChild(testBanner);

  confirmDialog = document.createElement('dialog');
  confirmDialog.id = 'builder-confirm';
  confirmDialog.className = 'mb-dialog';
  confirmDialog.setAttribute('aria-labelledby', 'mb-dlg-title');
  confirmDialog.innerHTML = `
    <h1 id='mb-dlg-title' data-mb='dlgTitle'>Confirm</h1>
    <p class='mb-dlg-body' data-mb='dlgBody'></p>
    <form method='dialog' class='mb-dlg-actions'>
      <button type='submit' value='cancel' class='btn' data-mb='dlgCancel' autofocus>CANCEL</button>
      <button type='submit' value='confirm' class='btn primary' data-mb='dlgConfirm'>CONFIRM</button>
    </form>
  `;
  document.body.appendChild(confirmDialog);

  for (const el of document.querySelectorAll('[data-mb]')) els[el.dataset.mb] = el;

  confirmDialog.addEventListener('close', () => {
    const val = confirmDialog.returnValue;
    confirmDialog.returnValue = '';
    const cb = confirmCallback;
    confirmCallback = null;
    if (!cb) return;
    if (val === 'confirm' && cb.onConfirm) cb.onConfirm();
    else if (val === 'cancel' && cb.onCancel) cb.onCancel();
  });

  wireToolbarRoving(els.toolbar);

  // Toolbar clicks
  els.toolSelect.addEventListener('click', () => setTool('select'));
  els.toolDraw.addEventListener('click', () => setTool('draw'));
  els.btnUndo.addEventListener('click', () => { if (els.btnUndo.getAttribute('aria-disabled') !== 'true') undo(); });
  els.btnRedo.addEventListener('click', () => { if (els.btnRedo.getAttribute('aria-disabled') !== 'true') redo(); });
  els.cam3d.addEventListener('click', () => { camGoalPitch = 0.58; });
  els.camTop.addEventListener('click', () => frameTrack(true));
  els.camFit.addEventListener('click', () => frameTrack(false));
  els.camTip.addEventListener('click', () => focusNode(mapData.nodes.length - 1));
  els.btnTest.addEventListener('click', startTestDrive);
  els.btnSave.addEventListener('click', () => { if (els.btnSave.getAttribute('aria-disabled') !== 'true') saveMap(false); });
  els.btnPublish.addEventListener('click', () => { if (els.btnPublish.getAttribute('aria-disabled') !== 'true') saveMap(true); });
  els.btnExit.addEventListener('click', requestExit);
  els.btnBackBuilder.addEventListener('click', returnFromTestDrive);

  // Palette tabs & collapse
  els.tabPieces.addEventListener('click', () => switchPaletteTab('pieces'));
  els.tabProps.addEventListener('click', () => switchPaletteTab('props'));
  els.togglePalette.addEventListener('click', () => {
    const collapsed = ui.querySelector('.mb-palette').classList.toggle('collapsed');
    els.togglePalette.textContent = collapsed ? '+' : '−';
  });

  // Track piece buttons
  els.pieceGrid.addEventListener('click', (e) => {
    const b = e.target.closest('[data-piece]');
    if (!b) return;
    game.audio();
    applyPiece(b.dataset.piece);
  });

  // Drag-and-drop (or click) props from palette into the 3D scene
  els.propGrid.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-prop]');
    if (!b || e.button !== 0) return;
    e.preventDefault();
    startPalettePropDrag(b.dataset.prop, e);
  });

  // Inspector tabs
  els.tabNode.addEventListener('click', () => switchInspectorTab('node'));
  els.tabMap.addEventListener('click', () => switchInspectorTab('map'));

  // Node stepper
  els.prevNode.addEventListener('click', () => selectNode(selectedIdx - 1));
  els.nextNode.addEventListener('click', () => selectNode(selectedIdx + 1));

  // Node sliders
  els.slElev.addEventListener('input', () => {
    const n = mapData.nodes[selectedIdx];
    if (!n) return;
    n.y = Number(els.slElev.value);
    syncSlider(els.slElev, els.valElev, 'm');
    rebuildTrack(false);
  });
  els.slElev.addEventListener('change', () => pushHistory('Adjusted elevation'));

  els.slBank.addEventListener('input', () => {
    const n = mapData.nodes[selectedIdx];
    if (!n) return;
    n.bank = Number(els.slBank.value);
    syncSlider(els.slBank, els.valBank, '°');
    rebuildTrack(false);
  });
  els.slBank.addEventListener('change', () => pushHistory('Adjusted banking'));

  const onCurveSliderInput = () => {
    syncSlider(els.slStretch, els.valStretch, '×');
    syncSlider(els.slBend, els.valBend, '°');
    syncSlider(els.slPitch, els.valPitch, '°');
    applyCurveSliders(Number(els.slStretch.value), Number(els.slBend.value), Number(els.slPitch.value));
  };
  for (const sl of [els.slStretch, els.slBend, els.slPitch]) {
    sl.addEventListener('input', onCurveSliderInput);
    sl.addEventListener('change', () => pushHistory('Shaped curve'));
  }

  // Node toggles
  els.chkCp.addEventListener('change', () => {
    const n = mapData.nodes[selectedIdx];
    if (!n || selectedIdx === 0 || selectedIdx === mapData.nodes.length - 1) return;
    n.cp = els.chkCp.checked;
    pushHistory(n.cp ? 'Added checkpoint' : 'Removed checkpoint');
    rebuildTrack(false);
  });
  els.chkGap.addEventListener('change', () => {
    const n = mapData.nodes[selectedIdx];
    if (!n || selectedIdx === 0 || selectedIdx === mapData.nodes.length - 1) return;
    n.gap = els.chkGap.checked;
    pushHistory(n.gap ? 'Added jump gap' : 'Closed jump gap');
    rebuildTrack(false);
  });
  els.chkBroken.addEventListener('change', () => {
    const n = mapData.nodes[selectedIdx];
    if (!n) return;
    n.broken = els.chkBroken.checked;
    pushHistory(n.broken ? 'Unlocked independent curve handles' : 'Locked smooth curve handles');
  });

  els.btnInsert.addEventListener('click', insertNodeAfterSelected);
  els.btnSmooth.addEventListener('click', autoSmoothSelected);
  els.btnDelNode.addEventListener('click', deleteSelectedNode);

  // Prop inspector controls
  els.backToNode.addEventListener('click', () => { selectedPropIdx = -1; rebuildGizmos(); updateInspectorNode(); });
  els.slPropY.addEventListener('input', () => {
    const p = mapData.props?.[selectedPropIdx];
    if (!p) return;
    p.y = Number(els.slPropY.value);
    syncSlider(els.slPropY, els.valPropY, 'm');
    rebuildGizmos();
  });
  els.slPropY.addEventListener('change', () => pushHistory('Adjusted prop height'));

  els.slPropRot.addEventListener('input', () => {
    const p = mapData.props?.[selectedPropIdx];
    if (!p) return;
    p.rot = round2((Number(els.slPropRot.value) * Math.PI) / 180);
    syncSlider(els.slPropRot, els.valPropRot, '°');
    rebuildGizmos();
  });
  els.slPropRot.addEventListener('change', () => pushHistory('Rotated decoration'));

  els.slPropScale.addEventListener('input', () => {
    const p = mapData.props?.[selectedPropIdx];
    if (!p) return;
    p.scale = Number(els.slPropScale.value);
    syncSlider(els.slPropScale, els.valPropScale, '×');
    rebuildGizmos();
  });
  els.slPropScale.addEventListener('change', () => pushHistory('Scaled decoration'));

  els.btnPropGround.addEventListener('click', () => {
    const p = mapData.props?.[selectedPropIdx];
    if (!p) return;
    p.y = groundY(p.x, p.z);
    pushHistory('Snapped decoration to ground');
    rebuildGizmos();
    updateInspectorNode();
  });
  els.btnPropDup.addEventListener('click', duplicateSelectedProp);
  els.btnDelProp.addEventListener('click', deleteSelectedProp);

  // Slot switcher
  els.slots.addEventListener('click', (e) => {
    const b = e.target.closest('[data-slot]');
    if (!b) return;
    const nextSlot = Number(b.dataset.slot);
    if (nextSlot === slot) return;
    if (dirty) {
      showConfirm({
        title: `Switch to Slot ${nextSlot}?`,
        body: `You have unsaved changes in Slot ${slot}. Discard them and switch?`,
        confirmLabel: 'SWITCH SLOT',
        cancelLabel: 'STAY HERE',
        danger: true,
        onConfirm: () => loadSlotIntoEditor(nextSlot),
      });
    } else {
      loadSlotIntoEditor(nextSlot);
    }
  });

  // Map metadata inputs
  els.mapName.addEventListener('input', () => { mapName = els.mapName.value; dirty = true; });
  els.difficulty.addEventListener('change', () => { difficulty = els.difficulty.value; dirty = true; });
  els.decor.addEventListener('change', () => { mapData.decor = els.decor.value; dirty = true; rebuildTrack(true); });
  els.slWidth.addEventListener('input', () => {
    mapData.width = Number(els.slWidth.value);
    syncSlider(els.slWidth, els.valWidth, 'm');
    dirty = true;
    rebuildTrack(false);
  });

  els.theme.addEventListener('change', () => {
    mapData.theme = els.theme.value;
    if (mapData.theme === 'custom' && !mapData.customTheme) {
      mapData.customTheme = { skyTop: 0x4f9eff, skyBot: 0xd8f0ff, ground: 0x7cc45c, road: 0x3d4150, accent: 0xff6a2b };
    }
    dirty = true;
    updateInspectorMap();
    rebuildTrack(true);
  });

  const bindColor = (el, key) => {
    el.addEventListener('input', () => {
      mapData.theme = 'custom';
      mapData.customTheme ||= { skyTop: 0x4f9eff, skyBot: 0xd8f0ff, ground: 0x7cc45c, road: 0x3d4150, accent: 0xff6a2b };
      mapData.customTheme[key] = parseHex(el.value);
      dirty = true;
      rebuildTrack(true);
    });
  };
  bindColor(els.colSkyTop, 'skyTop');
  bindColor(els.colSkyBot, 'skyBot');
  bindColor(els.colGround, 'ground');
  bindColor(els.colRoad, 'road');
  bindColor(els.colAccent, 'accent');

  els.btnTemplate.addEventListener('click', () => {
    const tpl = MAP_TEMPLATES.find((t) => t.id === els.templateSel.value);
    if (!tpl) return;
    showConfirm({
      title: `Load "${tpl.label}" template?`,
      body: 'This replaces the current track layout in the editor (you can still Undo it).',
      confirmLabel: 'LOAD TEMPLATE',
      cancelLabel: 'CANCEL',
      onConfirm: () => {
        mapData = tpl.build();
        selectedIdx = 1;
        selectedPropIdx = -1;
        pushHistory(`Loaded ${tpl.label}`);
        rebuildTrack(true);
        frameTrack(false);
        updateUI();
      },
    });
  });

  els.btnUnpub.addEventListener('click', toggleUnpublish);
  els.btnDelSlot.addEventListener('click', confirmDeleteSlot);

  window.addEventListener('skyrush:auth', async () => {
    await CustomMapStore.refresh();
    if (active) updateInspectorMap();
  });
}

function switchPaletteTab(tab) {
  paletteTab = tab;
  const isPieces = tab === 'pieces';
  els.tabPieces.setAttribute('aria-selected', String(isPieces));
  els.tabPieces.toggleAttribute('focusgroupstart', isPieces);
  els.tabProps.setAttribute('aria-selected', String(!isPieces));
  els.tabProps.toggleAttribute('focusgroupstart', !isPieces);
  els.panelPieces.hidden = !isPieces;
  els.panelProps.hidden = isPieces;
  els.palTips.innerHTML = isPieces
    ? '<b>Drag spheres</b> stretch track · <b>Drag pink orbs</b> bend curve · <b>Green arrow</b> lift/drop · <b>White ♦</b> insert bend'
    : '<b>Drag &amp; drop</b> any decor onto the 3D map · <b>Click prop</b> to move, lift, rotate or scale';
}

function switchInspectorTab(tab) {
  inspectorTab = tab;
  const isNode = tab === 'node';
  els.tabNode.setAttribute('aria-selected', String(isNode));
  els.tabNode.toggleAttribute('focusgroupstart', isNode);
  els.tabMap.setAttribute('aria-selected', String(!isNode));
  els.tabMap.toggleAttribute('focusgroupstart', !isNode);
  els.panelNode.hidden = !isNode;
  els.panelMap.hidden = isNode;
}

function renderStats() {
  if (!els.stats || !lastStats) return;
  const ver = verified ? ' · ✓ Verified' : '';
  const pub = published ? ' · 🌐 Live' : ' · Draft';
  const propCt = (mapData.props || []).length;
  els.stats.textContent = `${lastStats.totalLength}m · ${lastStats.checkpoints} CP · ${mapData.nodes.length}/${MAX_NODES} nodes · ${propCt} props${ver}${pub}`;
  if (els.warnings) {
    els.warnings.innerHTML = lastStats.warnings.length
      ? lastStats.warnings.map((w) => `<div>⚠ ${esc(w)}</div>`).join('')
      : '';
  }
}

function updateInspectorNode() {
  const prop = selectedPropIdx >= 0 ? mapData.props?.[selectedPropIdx] : null;
  els.nodeControls.classList.toggle('hidden', !!prop);
  els.propControls.classList.toggle('hidden', !prop);

  if (prop) {
    const meta = PROP_CATALOG.find((p) => p.id === prop.type);
    els.propTitle.textContent = `${meta?.icon || ''} ${meta?.label || prop.type} (#${selectedPropIdx + 1})`;
    els.slPropY.value = String(Math.round(prop.y));
    syncSlider(els.slPropY, els.valPropY, 'm');
    const deg = ((Math.round((prop.rot || 0) * 180 / Math.PI) % 360) + 360) % 360;
    els.slPropRot.value = String(deg);
    syncSlider(els.slPropRot, els.valPropRot, '°');
    els.slPropScale.value = String(prop.scale || 1);
    syncSlider(els.slPropScale, els.valPropScale, '×');
    return;
  }

  const nodes = mapData.nodes;
  selectedIdx = clamp(selectedIdx, 0, Math.max(0, nodes.length - 1));
  const n = nodes[selectedIdx];
  if (!n) return;

  const isStart = selectedIdx === 0;
  const isFinish = selectedIdx === nodes.length - 1;
  const roleTag = isStart ? ' (START)' : isFinish ? ' (FINISH)' : n.gap ? ' (JUMP)' : n.cp ? ' (CP)' : '';
  els.nodeTitle.textContent = `Node ${selectedIdx + 1} / ${nodes.length}${roleTag}`;
  els.prevNode.disabled = selectedIdx <= 0;
  els.nextNode.disabled = selectedIdx >= nodes.length - 1;

  els.slElev.value = String(Math.round(n.y));
  syncSlider(els.slElev, els.valElev, 'm');

  els.slBank.value = String(Math.round(n.bank || 0));
  syncSlider(els.slBank, els.valBank, '°');

  const m = getNodeCurveMetrics(selectedIdx);
  els.slStretch.value = String(m.stretch);
  syncSlider(els.slStretch, els.valStretch, '×');
  els.slBend.value = String(m.bend);
  syncSlider(els.slBend, els.valBend, '°');
  els.slPitch.value = String(m.pitch);
  syncSlider(els.slPitch, els.valPitch, '°');

  els.chkCp.checked = isFinish || !!n.cp;
  els.chkCp.disabled = isStart || isFinish;
  els.chkGap.checked = !!n.gap;
  els.chkGap.disabled = isStart || isFinish;
  els.chkBroken.checked = !!n.broken;
  els.btnDelNode.disabled = nodes.length <= MIN_NODES;
}

function updateInspectorMap() {
  const s1 = CustomMapStore.getMySlot(1);
  const s2 = CustomMapStore.getMySlot(2);
  els.slot1Sub.textContent = s1 ? `${s1.name} (${s1.published ? 'Live' : 'Draft'})` : 'Empty Slot';
  els.slot2Sub.textContent = s2 ? `${s2.name} (${s2.published ? 'Live' : 'Draft'})` : 'Empty Slot';
  for (const btn of els.slots.querySelectorAll('.mb-slot')) {
    btn.classList.toggle('sel', Number(btn.dataset.slot) === slot);
  }

  els.mapName.value = mapName;
  els.difficulty.value = difficulty;
  els.decor.value = mapData.decor || 'none';
  els.theme.value = mapData.theme || 'meadow';
  els.slWidth.value = String(mapData.width || 14);
  syncSlider(els.slWidth, els.valWidth, 'm');

  const isCustom = mapData.theme === 'custom';
  els.customColors.classList.toggle('hidden', !isCustom);
  if (isCustom && mapData.customTheme) {
    els.colSkyTop.value = hexStr(mapData.customTheme.skyTop);
    els.colSkyBot.value = hexStr(mapData.customTheme.skyBot);
    els.colGround.value = hexStr(mapData.customTheme.ground);
    els.colRoad.value = hexStr(mapData.customTheme.road);
    els.colAccent.value = hexStr(mapData.customTheme.accent);
  }

  els.btnUnpub.hidden = !published;
  els.btnPublish.textContent = published ? 'UPDATE LIVE' : 'PUBLISH';
  if (els.cloudNote) {
    const base = SkyCloud.available && !SkyCloud.user
      ? 'Sign in to publish your 2 maps globally.'
      : SkyCloud.available && SkyCloud.user
        ? `Signed in as ${SkyCloud.user.username} · 2 cloud map slots.`
        : 'Offline mode · 2 local map slots.';
    els.cloudNote.textContent = `♪ Custom Maps Synth Soundtrack · ${base}`;
  }
}

function updateUI() {
  renderStats();
  updateInspectorNode();
  updateInspectorMap();
  updateHistoryButtons();
}

function requestExit() {
  if (dirty) {
    showConfirm({
      title: 'Exit Map Builder?',
      body: 'You have unsaved changes. Discard them and return to the menu?',
      confirmLabel: 'EXIT WITHOUT SAVING',
      cancelLabel: 'KEEP BUILDING',
      danger: true,
      onConfirm: () => closeBuilder(true),
    });
  } else {
    closeBuilder(true);
  }
}

function closeBuilder(openCustomTab = true) {
  active = false;
  testing = false;
  drag = null;
  clearPropGhost();
  keysHeld.clear();
  ui.classList.add('hidden');
  testBanner.classList.add('hidden');
  document.body.classList.remove('in-builder');
  if (game?.canvas) game.canvas.style.cursor = '';
  if (gizmoRoot && game?.scene) {
    game.scene.remove(gizmoRoot);
  }
  game.exitToMenu(openCustomTab);
}

// ---- Public API for game.js --------------------------------------------------

export const SkyBuilder = {
  attach(hooks) {
    game = hooks;
    buildUI();
    game.canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    game.canvas.addEventListener('wheel', onWheel, { passive: false });
    game.canvas.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp);
  },

  async open(targetSlot = null) {
    if (!game) return;
    game.audio();
    await CustomMapStore.refresh();
    ensureGizmoRoot();
    active = true;
    testing = false;
    document.body.classList.add('in-builder');
    game.enterMode();
    if (!gizmoRoot.parent) game.scene.add(gizmoRoot);
    gizmoRoot.visible = true;
    ui.classList.remove('hidden');

    let useSlot = targetSlot;
    if (!useSlot) {
      useSlot = CustomMapStore.getMySlot(1) ? 1 : CustomMapStore.getMySlot(2) ? 2 : 1;
    }
    loadSlotIntoEditor(useSlot);
    setTool('select');
    switchPaletteTab('pieces');
    switchInspectorTab('node');
  },

  isActive() { return active; },
  isTesting() { return active && testing; },

  onTestFinish(time) {
    if (!active || !testing) return;
    verified = true;
    announce(`✓ Track verified in ${time.toFixed(2)}s! Ready to publish.`);
  },

  update(dt) {
    if (!active || testing) return;

    const panSpeed = camDist * 0.85 * dt;
    const right = new THREE.Vector3(Math.cos(camYaw), 0, -Math.sin(camYaw));
    const fwd = new THREE.Vector3(-Math.sin(camYaw), 0, -Math.cos(camYaw));
    if (keysHeld.has('KeyW') || keysHeld.has('ArrowUp')) camGoalTarget.addScaledVector(fwd, panSpeed);
    if (keysHeld.has('KeyS') || keysHeld.has('ArrowDown')) camGoalTarget.addScaledVector(fwd, -panSpeed);
    if (keysHeld.has('KeyD') || keysHeld.has('ArrowRight')) camGoalTarget.addScaledVector(right, panSpeed);
    if (keysHeld.has('KeyA') || keysHeld.has('ArrowLeft')) camGoalTarget.addScaledVector(right, -panSpeed);

    const k = 1 - Math.exp(-12 * dt);
    camTarget.lerp(camGoalTarget, k);
    camYaw += (camGoalYaw - camYaw) * k;
    camPitch += (camGoalPitch - camPitch) * k;
    camDist += (camGoalDist - camDist) * k;

    const cp = Math.cos(camPitch);
    const sp = Math.sin(camPitch);
    game.camera.position.set(
      camTarget.x + Math.sin(camYaw) * cp * camDist,
      Math.max(12, camTarget.y + sp * camDist),
      camTarget.z + Math.cos(camYaw) * cp * camDist,
    );
    game.camera.up.set(0, 1, 0);
    game.camera.lookAt(camTarget);
    if (Math.abs(game.camera.fov - 56) > 0.1) {
      game.camera.fov = 56;
      game.camera.updateProjectionMatrix();
    }
  },
};
