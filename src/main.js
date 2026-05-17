import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import handModelUrl from "../Hand and Forearm - Full.stl?url";
import "./styles.css";

const els = {
  viewport: document.querySelector("#viewport"),
  stlInput: document.querySelector("#stlInput"),
  sampleBtn: document.querySelector("#sampleBtn"),
  branchSampleBtn: document.querySelector("#branchSampleBtn"),
  handSampleBtn: document.querySelector("#handSampleBtn"),
  sectionMode: document.querySelector("#sectionMode"),
  pattern: document.querySelector("#pattern"),
  tendonToggle: document.querySelector("#tendonToggle"),
  reinforcementToggle: document.querySelector("#reinforcementToggle"),
  sensorToggle: document.querySelector("#sensorToggle"),
  carrierCount: document.querySelector("#carrierCount"),
  braidAngle: document.querySelector("#braidAngle"),
  yarnWidth: document.querySelector("#yarnWidth"),
  takeupSpeed: document.querySelector("#takeupSpeed"),
  timeline: document.querySelector("#timeline"),
  playBtn: document.querySelector("#playBtn"),
  resetBtn: document.querySelector("#resetBtn"),
  meshToggle: document.querySelector("#meshToggle"),
  freeToggle: document.querySelector("#freeToggle"),
  pathToggle: document.querySelector("#pathToggle"),
  gcodeBtn: document.querySelector("#gcodeBtn"),
  downloadLink: document.querySelector("#downloadLink"),
  gcodePreview: document.querySelector("#gcodePreview"),
  sectionCount: document.querySelector("#sectionCount"),
  islandCount: document.querySelector("#islandCount"),
  branchCount: document.querySelector("#branchCount"),
  branchSummary: document.querySelector("#branchSummary"),
  lessonPanel: document.querySelector("#lessonPanel"),
  partLength: document.querySelector("#partLength"),
  avgRadius: document.querySelector("#avgRadius"),
  carrierCountOut: document.querySelector("#carrierCountOut"),
  braidAngleOut: document.querySelector("#braidAngleOut"),
  yarnWidthOut: document.querySelector("#yarnWidthOut"),
  takeupSpeedOut: document.querySelector("#takeupSpeedOut"),
  timelineOut: document.querySelector("#timelineOut"),
  frontReadout: document.querySelector("#frontReadout"),
  rpmReadout: document.querySelector("#rpmReadout"),
  coverageReadout: document.querySelector("#coverageReadout"),
  warnings: document.querySelector("#warnings"),
};

const state = {
  geometry: null,
  mesh: null,
  sections: [],
  yarns: [],
  carriers: [],
  freeSpans: [],
  depositedGroup: new THREE.Group(),
  carrierGroup: new THREE.Group(),
  freeSpanGroup: new THREE.Group(),
  functionalGroup: new THREE.Group(),
  sliceInfo: {
    maxIslandCount: 0,
    branchedSectionCount: 0,
  },
  branchTracks: [],
  branchCarrierPlan: new Map(),
  branchCarrierOffsets: new Map(),
  baseWarnings: [],
  carrierCollision: null,
  progress: 0,
  playing: false,
  lastTime: 0,
  lastStatsKey: "",
  lastCollisionCheckMs: 0,
  collisionCheckIntervalMs: 250,
};

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0e1110);

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 10000);
camera.position.set(160, -260, 140);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.outputColorSpace = THREE.SRGBColorSpace;
els.viewport.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

const hemi = new THREE.HemisphereLight(0xf3fff1, 0x1e2920, 2.2);
scene.add(hemi);

const key = new THREE.DirectionalLight(0xffffff, 2.4);
key.position.set(120, -140, 220);
scene.add(key);

const grid = new THREE.GridHelper(260, 20, 0x4b5e4d, 0x263127);
grid.rotation.x = Math.PI / 2;
scene.add(grid);

scene.add(state.depositedGroup, state.carrierGroup, state.freeSpanGroup, state.functionalGroup);

const meshMaterial = new THREE.MeshStandardMaterial({
  color: 0x8da594,
  roughness: 0.72,
  metalness: 0.05,
  transparent: true,
  opacity: 0.34,
  side: THREE.DoubleSide,
});

const yarnMaterials = [
  new THREE.LineBasicMaterial({ color: 0x7fe0a5 }),
  new THREE.LineBasicMaterial({ color: 0xffcf5d }),
];
const freeMaterial = new THREE.LineBasicMaterial({ color: 0xf2f7ef, transparent: true, opacity: 0.82 });
const carrierMaterialA = new THREE.MeshStandardMaterial({ color: 0x7fe0a5 });
const carrierMaterialB = new THREE.MeshStandardMaterial({ color: 0xffcf5d });
const functionalMaterials = {
  tendon: new THREE.LineBasicMaterial({ color: 0xff5f76 }),
  reinforcement: new THREE.LineBasicMaterial({ color: 0x91b8ff }),
  sensor: new THREE.LineBasicMaterial({ color: 0xd58cff }),
};

const MACHINE = {
  carrierPlaneZOffsetMm: -24,
  carrierBranchClearanceMm: 18,
  carrierRingClearanceMm: 45,
  spoolDiameterMm: 9,
};

function resize() {
  const rect = els.viewport.getBoundingClientRect();
  renderer.setSize(rect.width, rect.height);
  camera.aspect = rect.width / Math.max(rect.height, 1);
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();

function updateOutputs() {
  els.carrierCountOut.value = els.carrierCount.value;
  els.braidAngleOut.value = `${els.braidAngle.value} deg`;
  els.yarnWidthOut.value = `${Number(els.yarnWidth.value).toFixed(1)} mm`;
  els.takeupSpeedOut.value = `${els.takeupSpeed.value} mm/min`;
  els.timelineOut.value = `${Math.round(state.progress * 100)}%`;
}

function getConfig() {
  return {
    carrierCount: Number(els.carrierCount.value),
    sectionMode: els.sectionMode.value,
    pattern: els.pattern.value,
    functionalYarns: {
      tendon: els.tendonToggle.checked,
      reinforcement: els.reinforcementToggle.checked,
      sensor: els.sensorToggle.checked,
    },
    braidAngleDeg: Number(els.braidAngle.value),
    yarnWidthMm: Number(els.yarnWidth.value),
    takeupSpeedMmMin: Number(els.takeupSpeed.value),
  };
}

function setMeshGeometry(geometry) {
  if (state.mesh) {
    scene.remove(state.mesh);
    state.mesh.geometry.dispose();
  }

  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  centerGeometryXY(geometry);
  state.geometry = geometry;
  state.mesh = new THREE.Mesh(geometry, meshMaterial);
  state.mesh.visible = els.meshToggle.checked;
  scene.add(state.mesh);

  state.sections = sliceGeometry(geometry, sectionSampleCount(geometry), els.sectionMode.value);
  fitCameraToGeometry(geometry);
  regenerate();
}

function sectionSampleCount(geometry) {
  const triangleCount = geometry.attributes.position.count / 3;
  if (triangleCount > 100000) return 86;
  if (triangleCount > 30000) return 68;
  return 56;
}

function centerGeometryXY(geometry) {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const center = new THREE.Vector3();
  box.getCenter(center);
  geometry.translate(-center.x, -center.y, -box.min.z);
  geometry.computeBoundingBox();
}

function fitCameraToGeometry(geometry) {
  const box = geometry.boundingBox;
  const size = new THREE.Vector3();
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z, 80);
  camera.position.set(maxDim * 1.15, -maxDim * 1.8, maxDim * 0.85);
  controls.target.set(0, 0, size.z * 0.48);
  controls.update();
}

function sliceGeometry(geometry, count, sectionMode) {
  const pos = geometry.attributes.position.array;
  const box = geometry.boundingBox;
  const length = Math.max(box.max.z - box.min.z, 1);
  const sections = [];
  state.sliceInfo = {
    maxIslandCount: 0,
    branchedSectionCount: 0,
  };

  for (let i = 0; i < count; i += 1) {
    const z = box.min.z + (length * i) / (count - 1);
    const segments = [];

    for (let t = 0; t < pos.length; t += 9) {
      const a = new THREE.Vector3(pos[t], pos[t + 1], pos[t + 2]);
      const b = new THREE.Vector3(pos[t + 3], pos[t + 4], pos[t + 5]);
      const c = new THREE.Vector3(pos[t + 6], pos[t + 7], pos[t + 8]);
      collectIntersectionSegment(a, b, c, z, segments);
    }

    const contours = buildSliceContours(segments);
    state.sliceInfo.maxIslandCount = Math.max(state.sliceInfo.maxIslandCount, contours.length);
    if (contours.length > 1) state.sliceInfo.branchedSectionCount += 1;
    const contourSections = contours.map((contour) => makeSection(z, contour, contours.length));
    const contour = selectContour(contours, sectionMode);
    if (contour.length > 4) {
      const section = makeSection(z, contour, contours.length);
      section.contours = contourSections;
      sections.push(section);
    }
  }

  const usableSections = smoothSectionGaps(sections);
  state.branchTracks = buildBranchTracks(usableSections);
  return usableSections;
}

function collectIntersectionSegment(a, b, c, z, out) {
  const edges = [
    [a, b],
    [b, c],
    [c, a],
  ];
  const hits = [];
  for (const [p0, p1] of edges) {
    const dz0 = p0.z - z;
    const dz1 = p1.z - z;
    if ((dz0 <= 0 && dz1 >= 0) || (dz0 >= 0 && dz1 <= 0)) {
      const denom = p1.z - p0.z;
      if (Math.abs(denom) < 1e-6) continue;
      const k = (z - p0.z) / denom;
      if (k >= 0 && k <= 1) {
        hits.push(new THREE.Vector2(p0.x + (p1.x - p0.x) * k, p0.y + (p1.y - p0.y) * k));
      }
    }
  }
  const unique = dedupePoints(hits, 0.001);
  if (unique.length === 2 && unique[0].distanceTo(unique[1]) > 0.001) {
    out.push([unique[0], unique[1]]);
  }
}

function dedupePoints(points, precision) {
  const unique = [];
  const seen = new Set();
  for (const p of points) {
    const key = pointKey(p, precision);
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(p);
    }
  }
  return unique;
}

function buildSliceContours(segments) {
  const pointByKey = new Map();
  const graph = new Map();
  for (const [a, b] of segments) {
    const ka = pointKey(a, 0.01);
    const kb = pointKey(b, 0.01);
    if (ka === kb) continue;
    pointByKey.set(ka, a);
    pointByKey.set(kb, b);
    if (!graph.has(ka)) graph.set(ka, new Set());
    if (!graph.has(kb)) graph.set(kb, new Set());
    graph.get(ka).add(kb);
    graph.get(kb).add(ka);
  }

  const visited = new Set();
  const contours = [];
  for (const key of graph.keys()) {
    if (visited.has(key)) continue;
    const stack = [key];
    const componentKeys = [];
    visited.add(key);

    while (stack.length) {
      const current = stack.pop();
      componentKeys.push(current);
      for (const next of graph.get(current) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          stack.push(next);
        }
      }
    }

    const contour = normalizeContour(componentKeys.map((k) => pointByKey.get(k)).filter(Boolean));
    if (contour.length > 4 && Math.abs(polygonArea(contour)) > 1) contours.push(contour);
  }

  contours.sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)));
  return contours;
}

function selectContour(contours, sectionMode) {
  if (contours.length === 0) return [];
  if (sectionMode === "envelope") {
    return convexHull(contours.flat());
  }
  return contours[0];
}

function normalizeContour(points) {
  const unique = dedupePoints(points, 0.01);
  if (unique.length < 5) return [];

  const center = unique.reduce((acc, p) => acc.add(p), new THREE.Vector2()).multiplyScalar(1 / unique.length);
  unique.sort((a, b) => Math.atan2(a.y - center.y, a.x - center.x) - Math.atan2(b.y - center.y, b.x - center.x));
  return unique;
}

function pointKey(point, precision) {
  return `${Math.round(point.x / precision)},${Math.round(point.y / precision)}`;
}

function polygonArea(points) {
  let area = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2;
}

function convexHull(points) {
  const unique = dedupePoints(points, 0.01).sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  if (unique.length <= 3) return unique;

  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const p of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = unique.length - 1; i >= 0; i -= 1) {
    const p = unique[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function makeSection(z, contour, islandCount) {
  const center = contour.reduce((acc, p) => acc.add(p), new THREE.Vector2()).multiplyScalar(1 / contour.length);
  let perimeter = 0;
  for (let i = 0; i < contour.length; i += 1) {
    perimeter += contour[i].distanceTo(contour[(i + 1) % contour.length]);
  }
  const avgRadius = contour.reduce((sum, p) => sum + p.distanceTo(center), 0) / contour.length;
  return { z, contour, center, perimeter, avgRadius, islandCount };
}

function smoothSectionGaps(sections) {
  return sections.filter((section) => Number.isFinite(section.perimeter) && section.perimeter > 1);
}

function buildBranchTracks(sections) {
  const tracks = [];
  let prevIslandCount = 0;
  let nextId = 1;

  for (let sectionIndex = 0; sectionIndex < sections.length; sectionIndex += 1) {
    const section = sections[sectionIndex];
    const contours = section.contours ?? [section];
    const usedTracks = new Set();
    const splitStarted = contours.length > 1 && prevIslandCount <= 1;

    for (const contourSection of contours) {
      let track = null;
      if (!splitStarted) {
        track = nearestOpenTrack(tracks, contourSection, sectionIndex, usedTracks);
      }
      if (!track) {
        track = { id: `B${nextId}`, sections: [], lastIndex: -1 };
        nextId += 1;
        tracks.push(track);
      }
      usedTracks.add(track.id);
      track.sections.push(contourSection);
      track.lastIndex = sectionIndex;
    }

    prevIslandCount = contours.length;
  }

  const branchTracks = tracks
    .map((track) => ({ ...track, sections: trimToBranchRegion(track.sections) }))
    .filter((track) => track.sections.length >= 6);

  return normalizeBranchTracks(branchTracks);
}

function nearestOpenTrack(tracks, contourSection, sectionIndex, usedTracks) {
  let best = null;
  let bestDistance = Infinity;
  for (const track of tracks) {
    if (usedTracks.has(track.id) || track.lastIndex !== sectionIndex - 1) continue;
    const previous = track.sections[track.sections.length - 1];
    const distance = previous.center.distanceTo(contourSection.center);
    const limit = Math.max(previous.avgRadius + contourSection.avgRadius + 18, 24);
    if (distance < bestDistance && distance < limit) {
      best = track;
      bestDistance = distance;
    }
  }
  return best;
}

function trimToBranchRegion(sections) {
  const branched = sections.filter((section) => section.islandCount > 1);
  if (state.sliceInfo.maxIslandCount > 1 && branched.length === 0) return [];
  return branched.length >= 6 ? branched : sections;
}

function normalizeBranchTracks(tracks) {
  const sorted = tracks
    .map((track) => {
      const centroidX = track.sections.reduce((sum, section) => sum + section.center.x, 0) / track.sections.length;
      const centroidY = track.sections.reduce((sum, section) => sum + section.center.y, 0) / track.sections.length;
      const avgPerimeter = track.sections.reduce((sum, section) => sum + section.perimeter, 0) / track.sections.length;
      const zMin = Math.min(...track.sections.map((section) => section.z));
      const zMax = Math.max(...track.sections.map((section) => section.z));
      const length = zMax - zMin;
      const slenderness = length / Math.max(avgPerimeter, 1);
      return { ...track, centroidX, centroidY, avgPerimeter, zMin, zMax, length, slenderness };
    })
    .sort((a, b) => a.centroidX - b.centroidX);

  const fingerLike = sorted.length > 5 ? chooseFingerTracks(sorted) : sorted;

  return fingerLike.map((track, index) => ({
    ...track,
    id: `F${index + 1}`,
    label: fingerLike.length === 5 ? `Finger ${index + 1}` : `Branch ${index + 1}`,
  }));
}

function chooseFingerTracks(tracks) {
  const sortedByLength = [...tracks].sort((a, b) => b.length - a.length);
  const longest = sortedByLength[0];
  const withoutTrunk = tracks.filter((track) => track !== longest);
  const ranked = withoutTrunk
    .map((track) => {
      const trunkPenalty = track.avgPerimeter > longest.avgPerimeter * 0.65 ? 2 : 0;
      const fingerScore = track.slenderness * 2 + track.zMin / Math.max(longest.zMax, 1) - trunkPenalty;
      return { track, fingerScore };
    })
    .sort((a, b) => b.fingerScore - a.fingerScore)
    .slice(0, 5)
    .map((item) => item.track);

  return ranked.sort((a, b) => a.centroidX - b.centroidX);
}

function surfacePoint(section, u) {
  const contour = section.contour;
  const target = wrap01(u) * section.perimeter;
  let walked = 0;
  for (let i = 0; i < contour.length; i += 1) {
    const a = contour[i];
    const b = contour[(i + 1) % contour.length];
    const d = a.distanceTo(b);
    if (walked + d >= target) {
      const k = (target - walked) / Math.max(d, 1e-6);
      return new THREE.Vector3(THREE.MathUtils.lerp(a.x, b.x, k), THREE.MathUtils.lerp(a.y, b.y, k), section.z);
    }
    walked += d;
  }
  const p = contour[0];
  return new THREE.Vector3(p.x, p.y, section.z);
}

function wrap01(value) {
  return ((value % 1) + 1) % 1;
}

function regenerate() {
  updateOutputs();
  state.lastStatsKey = "";
  state.lastCollisionCheckMs = 0;
  clearGroup(state.depositedGroup);
  clearGroup(state.carrierGroup);
  clearGroup(state.freeSpanGroup);
  clearGroup(state.functionalGroup);
  state.yarns = [];
  state.carriers = [];
  state.freeSpans = [];

  if (!state.geometry || state.sections.length < 2) {
    els.warnings.textContent = "Load an STL or sample mandrel to generate braid paths.";
    return;
  }

  const cfg = getConfig();
  state.baseWarnings = analyzeWarnings(cfg);
  state.carrierCollision = null;
  renderWarnings();

  if (cfg.sectionMode === "branches") {
    buildBranchYarns(cfg);
  } else {
    buildYarns(cfg);
  }
  buildCarriers(cfg);
  buildFunctionalYarns(cfg);
  updateStats(cfg);
  updateFrame();
}

function buildBranchYarns(cfg) {
  const tanAngle = Math.tan(THREE.MathUtils.degToRad(cfg.braidAngleDeg));
  const stepMultiplier = patternStepMultiplier(cfg.pattern);
  const tracks = state.branchTracks;
  const carrierPlan = allocateBranchCarriers(tracks, cfg.carrierCount);
  state.branchCarrierPlan = carrierPlan;
  state.branchCarrierOffsets = new Map();
  let globalCarrierOffset = 0;

  for (let trackIndex = 0; trackIndex < tracks.length; trackIndex += 1) {
    const track = tracks[trackIndex];
    const yarnsPerBranch = carrierPlan.get(track.id) ?? 4;
    const branchHalf = Math.max(1, yarnsPerBranch / 2);
    state.branchCarrierOffsets.set(track.id, globalCarrierOffset);

    for (let i = 0; i < yarnsPerBranch; i += 1) {
      const direction = i < branchHalf ? 1 : -1;
      const phase = (i % branchHalf) / branchHalf;
      const points = [];
      let u = phase;
      const pathSections = buildContinuousBranchSections(track);
      points.push(surfacePoint(pathSections[0], u));

      for (let s = 1; s < pathSections.length; s += 1) {
        const prev = pathSections[s - 1];
        const section = pathSections[s];
        const dz = section.z - prev.z;
        const perimeter = Math.max((section.perimeter + prev.perimeter) / 2, 1);
        u += direction * stepMultiplier * ((dz * tanAngle) / perimeter);
        points.push(surfacePoint(section, u));
      }

      const geometry = buildDepositedBranchGeometry(points, pathSections);
      geometry.setDrawRange(0, 0);
      const line = new THREE.LineSegments(geometry, yarnMaterials[i < branchHalf ? 0 : 1]);
      state.depositedGroup.add(line);
      state.yarns.push({
        points,
        line,
        direction,
        phase,
        track,
        pathSections,
        branchHalf,
        localIndex: i,
        globalIndex: globalCarrierOffset + i,
        trackIndex,
        branchDrawCounts: buildBranchDrawCounts(pathSections),
      });
    }
    globalCarrierOffset += yarnsPerBranch;
  }
}

function buildContinuousBranchSections(track) {
  const rootSections = state.sections.filter(
    (section) => section.z < track.zMin && (section.contours?.length ?? section.islandCount) <= 1,
  );
  const transitionSection = nearestRootTransitionSection(track);
  const sections = [...rootSections];
  if (transitionSection && !sections.some((section) => Math.abs(section.z - transitionSection.z) < 1e-6)) {
    sections.push(transitionSection);
  }
  sections.push(...track.sections);
  return dedupeSectionsByZ(sections).sort((a, b) => a.z - b.z);
}

function nearestRootTransitionSection(track) {
  let best = null;
  let bestDistance = Infinity;
  for (const section of state.sections) {
    if (section.z > track.zMin) continue;
    const distance = Math.abs(section.z - track.zMin);
    if (distance < bestDistance) {
      best = section;
      bestDistance = distance;
    }
  }
  return best;
}

function dedupeSectionsByZ(sections) {
  const byZ = new Map();
  for (const section of sections) {
    byZ.set(section.z.toFixed(6), section);
  }
  return [...byZ.values()];
}

function buildDepositedBranchGeometry(points, sections, endIndex = points.length - 1) {
  const segments = [];
  const last = Math.min(endIndex, points.length - 1, sections.length - 1);
  for (let i = 1; i <= last; i += 1) {
    if (isRootToBranchJump(sections[i - 1], sections[i])) continue;
    segments.push(points[i - 1], points[i]);
  }
  return new THREE.BufferGeometry().setFromPoints(segments);
}

function branchDrawVertexCount(sections, endIndex) {
  const last = Math.min(endIndex, sections.length - 1);
  let count = 0;
  for (let i = 1; i <= last; i += 1) {
    if (!isRootToBranchJump(sections[i - 1], sections[i])) count += 2;
  }
  return count;
}

function buildBranchDrawCounts(sections) {
  const counts = [0];
  let count = 0;
  for (let i = 1; i < sections.length; i += 1) {
    if (!isRootToBranchJump(sections[i - 1], sections[i])) count += 2;
    counts[i] = count;
  }
  return counts;
}

function isRootToBranchJump(previous, current) {
  const previousIsRoot = (previous.contours?.length ?? previous.islandCount) <= 1;
  const currentIsBranch = current.islandCount > 1;
  if (!previousIsRoot || !currentIsBranch) return false;
  const centerGap = previous.center.distanceTo(current.center);
  const allowedSurfaceReach = previous.avgRadius + current.avgRadius + 6;
  return centerGap > allowedSurfaceReach;
}

function allocateBranchCarriers(tracks, totalCarriers) {
  const plan = new Map();
  if (tracks.length === 0) return plan;

  const minEven = 4;
  const available = Math.max(totalCarriers, tracks.length * minEven);
  const totalPerimeter = Math.max(tracks.reduce((sum, track) => sum + track.avgPerimeter, 0), 1);
  let assigned = 0;

  for (const track of tracks) {
    const share = Math.max(minEven, Math.round((available * track.avgPerimeter) / totalPerimeter / 2) * 2);
    plan.set(track.id, share);
    assigned += share;
  }

  while (assigned > available) {
    const candidates = tracks.filter((track) => (plan.get(track.id) ?? 0) > minEven);
    if (candidates.length === 0) break;
    candidates.sort((a, b) => (plan.get(b.id) ?? 0) - (plan.get(a.id) ?? 0));
    const track = candidates[0];
    plan.set(track.id, (plan.get(track.id) ?? minEven) - 2);
    assigned -= 2;
  }

  while (assigned + 2 <= available) {
    const candidates = [...tracks].sort((a, b) => a.avgPerimeter / (plan.get(a.id) ?? 1) - b.avgPerimeter / (plan.get(b.id) ?? 1));
    const track = candidates[candidates.length - 1];
    plan.set(track.id, (plan.get(track.id) ?? minEven) + 2);
    assigned += 2;
  }

  return plan;
}

function buildYarns(cfg) {
  const sections = state.sections;
  const tanAngle = Math.tan(THREE.MathUtils.degToRad(cfg.braidAngleDeg));
  const half = Math.floor(cfg.carrierCount / 2);
  const stepMultiplier = patternStepMultiplier(cfg.pattern);

  for (let i = 0; i < cfg.carrierCount; i += 1) {
    const direction = i < half ? 1 : -1;
    const phase = (i % half) / half;
    const points = [];
    let u = phase;
    points.push(surfacePoint(sections[0], u));

    for (let s = 1; s < sections.length; s += 1) {
      const prev = sections[s - 1];
      const section = sections[s];
      const dz = section.z - prev.z;
      const perimeter = Math.max((section.perimeter + prev.perimeter) / 2, 1);
      u += direction * stepMultiplier * ((dz * tanAngle) / perimeter);
      points.push(surfacePoint(section, u));
    }

    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    geometry.setDrawRange(0, 1);
    const line = new THREE.Line(geometry, yarnMaterials[i < half ? 0 : 1]);
    state.depositedGroup.add(line);
    state.yarns.push({ points, line, direction, phase });
  }

  if (cfg.pattern === "triaxial") {
    buildAxialYarns();
  }
}

function buildAxialYarns() {
  const axialCount = Math.max(4, Math.floor(state.yarns.length / 4));
  for (let i = 0; i < axialCount; i += 1) {
    const u = i / axialCount;
    const points = state.sections.map((section) => surfacePoint(section, u));
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0x91b8ff }));
    state.depositedGroup.add(line);
    state.yarns.push({ points, line, direction: 0, phase: u, axial: true });
  }
}

function buildFunctionalYarns(cfg) {
  const activeRoles = Object.entries(cfg.functionalYarns)
    .filter(([, enabled]) => enabled)
    .map(([role]) => role);
  if (activeRoles.length === 0) return;

  const paths = cfg.sectionMode === "branches" ? buildBranchFunctionalPaths(activeRoles) : buildRootFunctionalPaths(activeRoles);
  for (const path of paths) {
    const geometry = new THREE.BufferGeometry().setFromPoints(path.points);
    const line = new THREE.Line(geometry, functionalMaterials[path.role]);
    line.userData.functionalPath = path;
    state.functionalGroup.add(line);
  }
}

function buildBranchFunctionalPaths(roles) {
  const paths = [];
  for (const track of state.branchTracks) {
    const sections = buildContinuousBranchSections(track);
    for (const role of roles) {
      const offsets = functionalOffsets(role);
      for (let i = 0; i < offsets.length; i += 1) {
        const u = offsets[i];
        paths.push({
          role,
          id: `${track.id}-${role}-${i + 1}`,
          branchId: track.id,
          branchLabel: track.label,
          sliding: role === "tendon",
          braidedIn: role !== "tendon",
          points: sections.map((section) => surfacePoint(section, u)),
        });
      }
    }
  }
  return paths;
}

function buildRootFunctionalPaths(roles) {
  const paths = [];
  for (const role of roles) {
    const offsets = functionalOffsets(role);
    for (let i = 0; i < offsets.length; i += 1) {
      const u = offsets[i];
      paths.push({
        role,
        id: `${role}-${i + 1}`,
        sliding: role === "tendon",
        braidedIn: role !== "tendon",
        points: state.sections.map((section) => surfacePoint(section, u)),
      });
    }
  }
  return paths;
}

function functionalOffsets(role) {
  if (role === "tendon") return [0.18, 0.82];
  if (role === "reinforcement") return [0, 0.25, 0.5, 0.75];
  if (role === "sensor") return [0.5];
  return [0];
}

function patternStepMultiplier(pattern) {
  if (pattern === "biaxial-2x2") return 0.72;
  return 1;
}

function buildCarriers(cfg) {
  const maxRadius = Math.max(...state.sections.map((section) => section.avgRadius));
  const planeZ = carrierPlaneZ();
  if (cfg.sectionMode !== "branches") {
    const ringRadius = maxRadius + MACHINE.carrierRingClearanceMm;
    const ringGeom = new THREE.TorusGeometry(ringRadius, 0.7, 8, 120);
    const ringMat = new THREE.MeshStandardMaterial({ color: 0x5f7462, transparent: true, opacity: 0.65 });
    const ring = new THREE.Mesh(ringGeom, ringMat);
    ring.position.z = planeZ;
    state.carrierGroup.add(ring);
  }

  const carrierGeom = new THREE.SphereGeometry(3.3, 16, 12);
  const half = Math.floor(cfg.carrierCount / 2);
  const carrierTotal = state.yarns.length || cfg.carrierCount;
  for (let i = 0; i < carrierTotal; i += 1) {
    const yarn = state.yarns[i];
    const mesh = new THREE.Mesh(carrierGeom, yarn?.direction === -1 || (!yarn && i >= half) ? carrierMaterialB : carrierMaterialA);
    mesh.userData.carrierId = carrierIdForYarn(yarn, i);
    state.carrierGroup.add(mesh);
    state.carriers.push(mesh);

    const spanGeom = makeDynamicSpanGeometry();
    const line = new THREE.Line(spanGeom, freeMaterial);
    line.frustumCulled = false;
    state.freeSpanGroup.add(line);
    state.freeSpans.push(line);
  }
}

function makeDynamicSpanGeometry() {
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(6);
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  return geometry;
}

function updateSpanGeometry(line, start, end) {
  const position = line.geometry.attributes.position;
  const values = position.array;
  values[0] = start.x;
  values[1] = start.y;
  values[2] = start.z;
  values[3] = end.x;
  values[4] = end.y;
  values[5] = end.z;
  position.needsUpdate = true;
}

function updateStats(cfg) {
  const box = state.geometry.boundingBox;
  const length = box.max.z - box.min.z;
  const avgRadius = state.sections.reduce((sum, section) => sum + section.avgRadius, 0) / state.sections.length;
  const circumference = Math.max(2 * Math.PI * avgRadius, 1);
  const yarnCount = cfg.sectionMode === "branches" && state.yarns.length > 0 ? state.yarns.length : cfg.carrierCount;
  const coverage = Math.min(100, (yarnCount * cfg.yarnWidthMm * 100) / circumference);
  const rpm = carrierRpm(cfg, avgRadius);
  const statsKey = [
    state.sections.length,
    state.sliceInfo.maxIslandCount,
    state.branchTracks.length,
    length.toFixed(1),
    avgRadius.toFixed(1),
    coverage.toFixed(0),
    rpm.toFixed(1),
    cfg.sectionMode,
    cfg.pattern,
    cfg.carrierCount,
    cfg.braidAngleDeg,
    cfg.yarnWidthMm,
    cfg.takeupSpeedMmMin,
    cfg.functionalYarns.tendon,
    cfg.functionalYarns.reinforcement,
    cfg.functionalYarns.sensor,
  ].join("|");
  if (statsKey === state.lastStatsKey) return;
  state.lastStatsKey = statsKey;

  els.sectionCount.textContent = String(state.sections.length);
  els.islandCount.textContent = String(state.sliceInfo.maxIslandCount);
  els.branchCount.textContent = cfg.sectionMode === "branches" ? String(state.branchTracks.length) : "0";
  els.partLength.textContent = `${length.toFixed(1)} mm`;
  els.avgRadius.textContent = `${avgRadius.toFixed(1)} mm`;
  els.coverageReadout.textContent = `${coverage.toFixed(0)}%`;
  els.rpmReadout.textContent = cfg.sectionMode === "branches" ? "free 2D" : `${rpm.toFixed(1)} rpm`;
  updateBranchSummary(cfg);
  updateLessonPanel(cfg, avgRadius, rpm, coverage);
}

function updateLessonPanel(cfg, avgRadius, rpm, coverage) {
  const perimeter = 2 * Math.PI * Math.max(avgRadius, 1);
  const pitch = perimeter / Math.max(Math.tan(THREE.MathUtils.degToRad(cfg.braidAngleDeg)), 0.01);
  const patternText = {
    "biaxial-1x1": "1-over-1 alternates crossings often; it is the cleanest mental model for learning braid topology.",
    "biaxial-2x2": "2-over-2 has longer floats; it changes interlacement density and can look more stable but less locked.",
    triaxial: "Triaxial adds axial yarns; this is useful when the part needs more lengthwise stiffness or tendon-like load paths.",
  }[cfg.pattern];

  els.lessonPanel.innerHTML = `<strong>Algorithmic braiding model</strong>
    <ul class="lesson-list">
      <li>${patternText}</li>
      <li><code>tan(angle) = circumferential speed / takeup speed</code></li>
      <li>Estimated pitch: ${pitch.toFixed(1)} mm per wrap. Carrier speed: ${cfg.sectionMode === "branches" ? "free-carrier path" : `${rpm.toFixed(2)} rpm`}. Coverage: ${coverage.toFixed(0)}%.</li>
      <li>${functionalLesson(cfg)}</li>
      <li>Key constraints: branch topology, yarn coverage, carrier separation, collisions, tension, and clean start/end regions.</li>
    </ul>`;
}

function functionalLesson(cfg) {
  const enabled = Object.entries(cfg.functionalYarns)
    .filter(([, value]) => value)
    .map(([role]) => role);
  if (enabled.length === 0) {
    return "Functional yarns off: the preview only shows structural braid yarns.";
  }
  return `Functional yarns: ${enabled.join(", ")}. Tendons are sliding actuation paths; reinforcement adds stiffness; sensors/conductors add signal paths.`;
}

function updateBranchSummary(cfg) {
  if (cfg.sectionMode !== "branches" || state.branchTracks.length === 0) {
    els.branchSummary.innerHTML = "";
    return;
  }

  els.branchSummary.innerHTML = state.branchTracks
    .map((track) => {
      const carriers = state.branchCarrierPlan.get(track.id) ?? 0;
      const length = Math.max(track.zMax - track.zMin, 0);
      return `<div class="branch-card">
        <strong>${track.label}</strong><span>${carriers} carriers</span>
        <span>${length.toFixed(1)} mm branch</span><span>${track.avgPerimeter.toFixed(1)} mm perimeter</span>
      </div>`;
    })
    .join("");
}

function carrierRpm(cfg, radius) {
  const circumSpeed = cfg.takeupSpeedMmMin * Math.tan(THREE.MathUtils.degToRad(cfg.braidAngleDeg));
  return circumSpeed / Math.max(2 * Math.PI * radius, 1);
}

function analyzeWarnings(cfg) {
  const warnings = [];
  if (state.sections.length < 24) warnings.push("Sparse section data: braid preview may be rough.");
  const radii = state.sections.map((s) => s.avgRadius);
  const minRadius = Math.min(...radii);
  const maxRadius = Math.max(...radii);
  if (maxRadius / Math.max(minRadius, 1) > 2.6) warnings.push("Large radius change: check yarn bridging near transitions.");
  if (state.sliceInfo.branchedSectionCount > 0) {
    if (cfg.sectionMode === "branches") {
      warnings.push(
        `${state.branchTracks.length} branch contours detected. Previewing continuous root-to-branch yarns with independent carriers on one shared 2D plane.`,
      );
    } else {
      const mode = cfg.sectionMode === "envelope" ? "outer envelope" : "largest island";
      warnings.push(
        `${state.sliceInfo.branchedSectionCount} sections have separate islands. Using ${mode}; switch to Continuous arm to branches for free-carrier branch planning.`,
      );
    }
  }
  if (cfg.braidAngleDeg > 65) warnings.push("High braid angle: carrier RPM may exceed machine limits.");
  if (cfg.braidAngleDeg < 25) warnings.push("Low braid angle: coverage may be sparse.");
  if (cfg.pattern === "triaxial" && cfg.sectionMode === "branches") {
    warnings.push("Triaxial branch mode is illustrative: axial yarn routing at finger junctions needs a dedicated junction solver.");
  }
  if (cfg.functionalYarns.tendon) {
    warnings.push("Tendon paths are routing guides only: real tendons need sleeves, anchors, friction limits, and actuation-side exits.");
  }
  return warnings;
}

function updateFrame() {
  if (!state.geometry || state.yarns.length === 0) return;
  state.progress = Number(els.timeline.value) / 1000;
  const cfg = getConfig();
  const sections = state.sections;
  const maxIndex = Math.max(1, Math.floor((sections.length - 1) * state.progress));
  const frontSection = sections[maxIndex];
  const avgRadius = state.sections.reduce((sum, section) => sum + section.avgRadius, 0) / state.sections.length;
  const rpm = carrierRpm(cfg, avgRadius);
  const maxRadius = Math.max(...state.sections.map((section) => section.avgRadius));
  const ringRadius = maxRadius + MACHINE.carrierRingClearanceMm;
  const spin = state.progress * Math.PI * 2 * Math.max(1, rpm);
  const half = Math.floor(cfg.carrierCount / 2);
  const planeZ = carrierPlaneZ();
  const modelOffsetZ = planeZ - frontSection.z;

  state.depositedGroup.visible = els.pathToggle.checked;
  state.freeSpanGroup.visible = els.freeToggle.checked;
  if (state.mesh) state.mesh.visible = els.meshToggle.checked;
  setModelFeedOffset(modelOffsetZ);

  if (cfg.sectionMode === "branches") {
    updateBranchFrame(cfg);
    return;
  }

  for (let i = 0; i < state.yarns.length; i += 1) {
    const yarn = state.yarns[i];
    yarn.line.geometry.setDrawRange(0, maxIndex + 1);

    const direction = i < half ? 1 : -1;
    const angle = Math.PI * 2 * interleavedCarrierPhase(i, half) + direction * spin;
    const carrierPoint = new THREE.Vector3(
      Math.cos(angle) * ringRadius,
      Math.sin(angle) * ringRadius,
      planeZ,
    );
    const contactPoint = toMachinePoint(yarn.points[maxIndex], modelOffsetZ);
    state.carriers[i].position.copy(carrierPoint);
    updateSpanGeometry(state.freeSpans[i], carrierPoint, contactPoint);
  }

  updateCarrierCollisionWarningThrottled();
  els.frontReadout.textContent = `${frontSection.z.toFixed(1)} mm`;
  els.timelineOut.value = `${Math.round(state.progress * 100)}%`;
}

function updateBranchFrame(cfg) {
  const avgRadius = state.sections.reduce((sum, section) => sum + section.avgRadius, 0) / state.sections.length;
  const rpm = carrierRpm(cfg, avgRadius);
  const spin = state.progress * Math.PI * 2 * Math.max(1, rpm);
  const planeZ = carrierPlaneZ();
  let frontZ = 0;
  const frames = [];

  for (let i = 0; i < state.yarns.length; i += 1) {
    const yarn = state.yarns[i];
    const maxIndex = Math.max(1, Math.floor((yarn.points.length - 1) * state.progress));
    yarn.line.geometry.setDrawRange(0, yarn.branchDrawCounts?.[maxIndex] ?? branchDrawVertexCount(yarn.pathSections, maxIndex));

    const section = yarn.pathSections[maxIndex] ?? yarn.track.sections[Math.min(maxIndex, yarn.track.sections.length - 1)];
    const localDenom = yarn.branchHalf;
    const carrierTotalHalf = Math.max(1, Math.floor(state.yarns.length / 2));
    const localPhase =
      section.z < yarn.track.zMin
        ? interleavedCarrierPhase(yarn.globalIndex, carrierTotalHalf)
        : interleavedCarrierPhase(yarn.localIndex, localDenom);
    const angle = localPhase * Math.PI * 2 + yarn.direction * spin;
    const ringRadius = section.avgRadius + MACHINE.carrierBranchClearanceMm;
    const carrierPoint = new THREE.Vector3(
      section.center.x + Math.cos(angle) * ringRadius,
      section.center.y + Math.sin(angle) * ringRadius,
      planeZ,
    );
    frontZ = Math.max(frontZ, section.z);
    frames.push({ i, carrierPoint, contactPoint: yarn.points[maxIndex] });
  }

  const modelOffsetZ = planeZ - frontZ;
  setModelFeedOffset(modelOffsetZ);

  for (const frame of frames) {
    const contactPoint = toMachinePoint(frame.contactPoint, modelOffsetZ);
    state.carriers[frame.i].position.copy(frame.carrierPoint);
    updateSpanGeometry(state.freeSpans[frame.i], frame.carrierPoint, contactPoint);
  }

  updateCarrierCollisionWarningThrottled();
  els.frontReadout.textContent = `${frontZ.toFixed(1)} mm`;
  els.timelineOut.value = `${Math.round(state.progress * 100)}%`;
}

function carrierPlaneZ() {
  return (state.geometry?.boundingBox?.min.z ?? 0) + MACHINE.carrierPlaneZOffsetMm;
}

function setModelFeedOffset(z) {
  if (state.mesh) state.mesh.position.z = z;
  state.depositedGroup.position.z = z;
  state.functionalGroup.position.z = z;
}

function toMachinePoint(point, modelOffsetZ) {
  return new THREE.Vector3(point.x, point.y, point.z + modelOffsetZ);
}

function carrierIdForYarn(yarn, index) {
  if (yarn?.track) return `${yarn.track.id}-C${String(yarn.localIndex + 1).padStart(2, "0")}`;
  return `C${String(index + 1).padStart(2, "0")}`;
}

function interleavedCarrierPhase(index, halfCount) {
  const half = Math.max(1, Math.floor(halfCount));
  const familyIndex = index % half;
  const slotIndex = index < half ? familyIndex * 2 : familyIndex * 2 + 1;
  return slotIndex / (half * 2);
}

function updateCarrierCollisionWarning() {
  state.carrierCollision = carrierClearanceReport(state.carriers, MACHINE.spoolDiameterMm);
  renderWarnings();
}

function updateCarrierCollisionWarningThrottled() {
  const now = performance.now();
  if (now - state.lastCollisionCheckMs < state.collisionCheckIntervalMs) return;
  state.lastCollisionCheckMs = now;
  updateCarrierCollisionWarning();
}

function carrierClearanceReport(carriers, minimumSeparationMm) {
  if (carriers.length < 2) return null;
  let closest = null;
  for (let i = 0; i < carriers.length; i += 1) {
    for (let j = i + 1; j < carriers.length; j += 1) {
      const a = carriers[i];
      const b = carriers[j];
      const distance = Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y);
      if (!closest || distance < closest.distance) {
        closest = {
          a: a.userData.carrierId ?? `C${i + 1}`,
          b: b.userData.carrierId ?? `C${j + 1}`,
          distance,
        };
      }
    }
  }
  if (!closest || closest.distance >= minimumSeparationMm) return null;
  return `Spool collision risk: ${closest.a} and ${closest.b} are ${closest.distance.toFixed(1)} mm apart on the carrier plane; minimum spool-center spacing is ${minimumSeparationMm.toFixed(1)} mm.`;
}

function renderWarnings() {
  els.warnings.textContent = [...state.baseWarnings, state.carrierCollision].filter(Boolean).join(" ");
}

function clearGroup(group) {
  while (group.children.length) {
    const child = group.children.pop();
    child.geometry?.dispose();
  }
}

function generateGcode() {
  if (!state.geometry || state.sections.length < 2) return "";
  const cfg = getConfig();
  if (cfg.sectionMode === "branches") return JSON.stringify(generateBranchProgram(cfg), null, 2);
  const tanAngle = Math.tan(THREE.MathUtils.degToRad(cfg.braidAngleDeg));
  const lines = [
    "; Braid Slicer POC",
    "; Axes: Z = takeup/feed, A = carrier ring rotation",
    "G21",
    "G90",
    "G92 Z0 A0",
  ];
  let aDeg = 0;
  for (let i = 1; i < state.sections.length; i += 1) {
    const prev = state.sections[i - 1];
    const section = state.sections[i];
    const dz = section.z - prev.z;
    const radius = Math.max((section.avgRadius + prev.avgRadius) / 2, 1);
    aDeg += THREE.MathUtils.radToDeg((dz * tanAngle) / radius);
    lines.push(`G1 Z${section.z.toFixed(3)} A${aDeg.toFixed(3)} F${cfg.takeupSpeedMmMin.toFixed(0)}`);
  }
  lines.push("M30");
  return `${lines.join("\n")}\n`;
}

function generateBranchProgram(cfg) {
  const carrierPlane = carrierPlaneZ();
  return {
    programType: "ideal-free-2d-carrier-continuous-branch-preview",
    note: "Intermediate program for a free-carrier machine with all carriers constrained to one fixed machine plane. The model feed moves each active braid section to that plane.",
    generatedAt: new Date().toISOString(),
    machineAssumption: {
      carrierMotion: "independent-single-2d-plane",
      carrierPlaneZ: Number(carrierPlane.toFixed(3)),
      spoolDiameterMm: MACHINE.spoolDiameterMm,
      branchStrategy: "continuous-root-to-finger-groups",
      constrainedByCurrentRingBraiders: false,
    },
    braid: {
      angleDeg: cfg.braidAngleDeg,
      pattern: cfg.pattern,
      yarnWidthMm: cfg.yarnWidthMm,
      requestedCarrierCount: cfg.carrierCount,
      takeupSpeedMmMin: cfg.takeupSpeedMmMin,
    },
    functionalYarns: buildFunctionalProgramPaths(cfg),
    branches: state.branchTracks.map((track) => buildBranchProgramTrack(track, cfg)),
  };
}

function buildFunctionalProgramPaths(cfg) {
  const activeRoles = Object.entries(cfg.functionalYarns)
    .filter(([, enabled]) => enabled)
    .map(([role]) => role);
  if (activeRoles.length === 0) return [];

  return (cfg.sectionMode === "branches" ? buildBranchFunctionalPaths(activeRoles) : buildRootFunctionalPaths(activeRoles)).map((path) => ({
    id: path.id,
    role: path.role,
    branchId: path.branchId ?? null,
    branchLabel: path.branchLabel ?? null,
    sliding: path.sliding,
    braidedIn: path.braidedIn,
    anchorStart: vectorToJson(path.points[0]),
    anchorEnd: vectorToJson(path.points[path.points.length - 1]),
    points: path.points.map(vectorToJson),
  }));
}

function vectorToJson(point) {
  return {
    x: Number(point.x.toFixed(3)),
    y: Number(point.y.toFixed(3)),
    z: Number(point.z.toFixed(3)),
  };
}

function buildBranchProgramTrack(track, cfg) {
  const frames = [];
  const carrierCount = state.branchCarrierPlan.get(track.id) ?? 0;
  const half = Math.max(1, carrierCount / 2);
  const globalOffset = state.branchCarrierOffsets.get(track.id) ?? 0;
  const globalHalf = Math.max(
    1,
    Math.floor([...state.branchCarrierPlan.values()].reduce((sum, count) => sum + count, 0) / 2),
  );
  const tanAngle = Math.tan(THREE.MathUtils.degToRad(cfg.braidAngleDeg));
  const pathSections = buildContinuousBranchSections(track);
  const avgRadius = pathSections.reduce((sum, section) => sum + section.avgRadius, 0) / pathSections.length;
  const rpm = carrierRpm(cfg, avgRadius);
  const planeZ = carrierPlaneZ();
  let aDeg = 0;

  for (let i = 0; i < pathSections.length; i += 1) {
    const section = pathSections[i];
    if (i > 0) {
      const prev = pathSections[i - 1];
      const dz = section.z - prev.z;
      const radius = Math.max((section.avgRadius + prev.avgRadius) / 2, 1);
      aDeg += THREE.MathUtils.radToDeg((dz * tanAngle) / radius);
    }

    const carriers = [];
    for (let c = 0; c < carrierCount; c += 1) {
      const direction = c < half ? 1 : -1;
      const activeRegion = section.z < track.zMin ? "root" : "branch";
      const localPhase =
        activeRegion === "root" ? interleavedCarrierPhase(globalOffset + c, globalHalf) : interleavedCarrierPhase(c, half);
      const angle = localPhase * Math.PI * 2 + direction * THREE.MathUtils.degToRad(aDeg);
      const carrierRadius = section.avgRadius + MACHINE.carrierBranchClearanceMm;
      carriers.push({
        id: `${track.id}-C${String(c + 1).padStart(2, "0")}`,
        branchId: track.id,
        activeRegion,
        direction: direction === 1 ? "cw" : "ccw",
        position: {
          x: Number((section.center.x + Math.cos(angle) * carrierRadius).toFixed(3)),
          y: Number((section.center.y + Math.sin(angle) * carrierRadius).toFixed(3)),
          z: Number(planeZ.toFixed(3)),
        },
      });
    }
    const clearance = carrierClearanceReportFromProgram(carriers, MACHINE.spoolDiameterMm);

    frames.push({
      timeSec: Number(((section.z - pathSections[0].z) / Math.max(cfg.takeupSpeedMmMin / 60, 1)).toFixed(3)),
      takeup: {
        z: Number(section.z.toFixed(3)),
        feedRateMmMin: cfg.takeupSpeedMmMin,
        modelOffsetToCarrierPlaneZ: Number((planeZ - section.z).toFixed(3)),
      },
      localRotationDeg: Number(aDeg.toFixed(3)),
      spoolClearance: clearance,
      carriers,
    });
  }

  return {
    id: track.id,
    label: track.label,
    carrierCount,
    zRange: [Number(pathSections[0].z.toFixed(3)), Number(pathSections[pathSections.length - 1].z.toFixed(3))],
    branchZRange: [Number(track.zMin.toFixed(3)), Number(track.zMax.toFixed(3))],
    averagePerimeterMm: Number(track.avgPerimeter.toFixed(3)),
    equivalentLocalRotationRpm: Number(rpm.toFixed(3)),
    frames,
  };
}

function carrierClearanceReportFromProgram(carriers, minimumSeparationMm) {
  let minimumDistance = Infinity;
  let nearestPair = null;
  for (let i = 0; i < carriers.length; i += 1) {
    for (let j = i + 1; j < carriers.length; j += 1) {
      const a = carriers[i];
      const b = carriers[j];
      const distance = Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y);
      if (distance < minimumDistance) {
        minimumDistance = distance;
        nearestPair = [a.id, b.id];
      }
    }
  }
  return {
    minimumSeparationMm,
    nearestPair,
    minimumDistanceMm: Number(minimumDistance.toFixed(3)),
    collisionRisk: minimumDistance < minimumSeparationMm,
  };
}

function createSampleMandrel() {
  const points = [];
  const length = 150;
  for (let i = 0; i <= 36; i += 1) {
    const z = (length * i) / 36;
    const t = i / 36;
    const radius = 22 + Math.sin(t * Math.PI) * 14 + Math.sin(t * Math.PI * 3) * 3;
    points.push(new THREE.Vector2(radius, z));
  }
  const geometry = new THREE.LatheGeometry(points, 96);
  geometry.rotateX(Math.PI / 2);
  return geometry.toNonIndexed();
}

function createBranchSample() {
  const palm = new THREE.CylinderGeometry(24, 30, 82, 72, 10, false).rotateX(Math.PI / 2);
  palm.translate(0, 0, 41);

  const geometries = [palm.toNonIndexed()];
  const fingerXs = [-25, -12, 0, 12, 25];
  for (let i = 0; i < fingerXs.length; i += 1) {
    const radius = i === 0 || i === 4 ? 5.5 : 6.5;
    const length = i === 2 ? 78 : 66;
    const finger = new THREE.CylinderGeometry(radius, radius + 1.2, length, 32, 8, false).rotateX(Math.PI / 2);
    finger.translate(fingerXs[i], i === 0 ? -6 : 0, 82 + length / 2);
    geometries.push(finger.toNonIndexed());
  }
  return combineGeometries(geometries);
}

function combineGeometries(geometries) {
  const positions = [];
  for (const geometry of geometries) {
    const pos = geometry.attributes.position.array;
    positions.push(...pos);
  }
  const combined = new THREE.BufferGeometry();
  combined.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return combined;
}

function animate(time) {
  requestAnimationFrame(animate);
  if (state.playing) {
    const dt = Math.min((time - state.lastTime) / 1000, 0.05);
    const next = Number(els.timeline.value) + dt * 120;
    els.timeline.value = String(next > 1000 ? 1000 : next);
    if (next >= 1000) state.playing = false;
    els.playBtn.textContent = state.playing ? "Pause" : "Play";
    updateFrame();
  }
  state.lastTime = time;
  controls.update();
  renderer.render(scene, camera);
}

els.stlInput.addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  const buffer = await file.arrayBuffer();
  const geometry = new STLLoader().parse(buffer).toNonIndexed();
  setMeshGeometry(geometry);
});

els.sampleBtn.addEventListener("click", () => setMeshGeometry(createSampleMandrel()));
els.branchSampleBtn.addEventListener("click", () => setMeshGeometry(createBranchSample()));
els.handSampleBtn.addEventListener("click", async () => {
  els.sectionMode.value = "branches";
  const geometry = await loadStlFromUrl(handModelUrl);
  setMeshGeometry(geometry);
});

async function loadStlFromUrl(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load STL: ${response.status}`);
  const buffer = await response.arrayBuffer();
  return new STLLoader().parse(buffer).toNonIndexed();
}

for (const input of [els.carrierCount, els.braidAngle, els.yarnWidth, els.takeupSpeed]) {
  input.addEventListener("input", regenerate);
}

els.pattern.addEventListener("change", regenerate);

for (const input of [els.tendonToggle, els.reinforcementToggle, els.sensorToggle]) {
  input.addEventListener("change", regenerate);
}

els.sectionMode.addEventListener("change", () => {
  if (!state.geometry) return;
  state.sections = sliceGeometry(state.geometry, sectionSampleCount(state.geometry), els.sectionMode.value);
  regenerate();
});

for (const input of [els.meshToggle, els.freeToggle, els.pathToggle]) {
  input.addEventListener("input", updateFrame);
}

els.timeline.addEventListener("input", updateFrame);
els.playBtn.addEventListener("click", () => {
  state.playing = !state.playing;
  els.playBtn.textContent = state.playing ? "Pause" : "Play";
});
els.resetBtn.addEventListener("click", () => {
  state.playing = false;
  els.playBtn.textContent = "Play";
  els.timeline.value = "0";
  updateFrame();
});
els.gcodeBtn.addEventListener("click", () => {
  const gcode = generateGcode();
  els.gcodePreview.textContent = gcode;
  const isJson = getConfig().sectionMode === "branches";
  const blob = new Blob([gcode], { type: isJson ? "application/json" : "text/plain" });
  els.downloadLink.href = URL.createObjectURL(blob);
  els.downloadLink.download = isJson ? "free-2d-carrier-braid-program.json" : "braid-program.gcode";
  els.downloadLink.classList.add("ready");
});

updateOutputs();
setMeshGeometry(createSampleMandrel());
requestAnimationFrame(animate);
