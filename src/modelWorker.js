import * as THREE from "three";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { createBranchedBraidPlan } from "./planner/branchPlanner.js";
import { buildMeshGraph } from "./planner/meshGraph.js";

let geometry = null;
let meshGraph = null;
let sections = [];
let branchTracks = [];
let sliceInfo = { maxIslandCount: 0, branchedSectionCount: 0 };

self.onmessage = async (event) => {
  const { id, type, payload } = event.data ?? {};
  try {
    if (type === "prepareStl") {
      progress(id, "Parsing STL", 12);
      const parsed = new STLLoader().parse(payload.buffer).toNonIndexed();
      prepareGeometry(id, parsed, payload.sectionMode);
      return;
    }
    if (type === "prepareGeometry") {
      progress(id, "Preparing geometry", 10);
      const parsed = geometryFromArrays(payload);
      prepareGeometry(id, parsed, payload.sectionMode);
      return;
    }
    if (type === "reslice") {
      if (!geometry) throw new Error("No model is loaded.");
      progress(id, "Slicing sections", 20);
      rebuildSections(payload.sectionMode);
      postResult(id, type, {
        sections: serializeSections(sections),
        branchTracks: serializeBranchTracks(branchTracks),
        sliceInfo,
      });
      return;
    }
    if (type === "branchPlan") {
      if (!meshGraph || sections.length < 2) throw new Error("No prepared model is available.");
      progress(id, "Routing branch yarns", 15);
      const plan = createBranchedBraidPlan({
        meshGraph,
        sections,
        branchTracks,
        carrierCount: payload.carrierCount,
        braidAngleDeg: payload.braidAngleDeg,
        pattern: payload.pattern,
      });
      progress(id, "Sending branch plan", 92);
      postResult(id, type, { plan: serializePlan(plan) });
    }
  } catch (error) {
    self.postMessage({ id, type: "error", error: error?.message ?? String(error) });
  }
};

function prepareGeometry(id, parsed, sectionMode) {
  progress(id, "Centering model", 24);
  centerGeometryXY(parsed);
  parsed.computeVertexNormals();
  parsed.computeBoundingBox();
  geometry = parsed;

  progress(id, "Building mesh graph", 42);
  meshGraph = buildMeshGraph(geometry);

  progress(id, "Slicing sections", 68);
  rebuildSections(sectionMode);

  progress(id, "Sending model", 94);
  const position = geometry.attributes.position.array.slice();
  const normal = geometry.attributes.normal?.array.slice() ?? null;
  const box = boxToJson(geometry.boundingBox);
  self.postMessage(
    {
      id,
      type: "result",
      resultType: "prepare",
      payload: {
        position,
        normal,
        boundingBox: box,
        meshGraphStats: meshGraph.stats,
        sections: serializeSections(sections),
        branchTracks: serializeBranchTracks(branchTracks),
        sliceInfo,
      },
    },
    normal ? [position.buffer, normal.buffer] : [position.buffer],
  );
}

function rebuildSections(sectionMode) {
  sections = sliceGeometry(geometry, sectionSampleCount(geometry), sectionMode);
}

function geometryFromArrays(payload) {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(new Float32Array(payload.position), 3));
  return geom.toNonIndexed();
}

function progress(id, label, value) {
  self.postMessage({ id, type: "progress", label, value });
}

function postResult(id, resultType, payload) {
  self.postMessage({ id, type: "result", resultType, payload });
}

function sectionSampleCount(inputGeometry) {
  const triangleCount = inputGeometry.attributes.position.count / 3;
  if (triangleCount > 100000) return 86;
  if (triangleCount > 30000) return 68;
  return 56;
}

function centerGeometryXY(inputGeometry) {
  inputGeometry.computeBoundingBox();
  const box = inputGeometry.boundingBox;
  const center = new THREE.Vector3();
  box.getCenter(center);
  inputGeometry.translate(-center.x, -center.y, -box.min.z);
  inputGeometry.computeBoundingBox();
}

function sliceGeometry(inputGeometry, count, sectionMode) {
  const pos = inputGeometry.attributes.position.array;
  const box = inputGeometry.boundingBox;
  const length = Math.max(box.max.z - box.min.z, 1);
  const nextSections = [];
  sliceInfo = { maxIslandCount: 0, branchedSectionCount: 0 };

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
    sliceInfo.maxIslandCount = Math.max(sliceInfo.maxIslandCount, contours.length);
    if (contours.length > 1) sliceInfo.branchedSectionCount += 1;
    const contourSections = contours.map((contour) => makeSection(z, contour, contours.length));
    const contour = selectContour(contours, sectionMode);
    if (contour.length > 4) {
      const section = makeSection(z, contour, contours.length);
      section.contours = contourSections;
      nextSections.push(section);
    }
  }

  const usableSections = smoothSectionGaps(nextSections);
  branchTracks = buildBranchTracks(usableSections);
  return usableSections;
}

function collectIntersectionSegment(a, b, c, z, out) {
  const hits = [];
  for (const [p0, p1] of [[a, b], [b, c], [c, a]]) {
    const dz0 = p0.z - z;
    const dz1 = p1.z - z;
    if ((dz0 <= 0 && dz1 >= 0) || (dz0 >= 0 && dz1 <= 0)) {
      const denom = p1.z - p0.z;
      if (Math.abs(denom) < 1e-6) continue;
      const k = (z - p0.z) / denom;
      if (k >= 0 && k <= 1) hits.push(new THREE.Vector2(p0.x + (p1.x - p0.x) * k, p0.y + (p1.y - p0.y) * k));
    }
  }
  const unique = dedupePoints(hits, 0.001);
  if (unique.length === 2 && unique[0].distanceTo(unique[1]) > 0.001) out.push([unique[0], unique[1]]);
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
  if (sectionMode === "envelope") return convexHull(contours.flat());
  return contours[0];
}

function normalizeContour(points) {
  const unique = dedupePoints(points, 0.01);
  if (unique.length < 5) return [];
  const center = unique.reduce((acc, p) => acc.add(p), new THREE.Vector2()).multiplyScalar(1 / unique.length);
  unique.sort((a, b) => Math.atan2(a.y - center.y, a.x - center.x) - Math.atan2(b.y - center.y, b.x - center.x));
  return unique;
}

function dedupePoints(points, precision) {
  const unique = [];
  const seen = new Set();
  for (const point of points) {
    const key = pointKey(point, precision);
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(point);
    }
  }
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
  for (let i = 0; i < contour.length; i += 1) perimeter += contour[i].distanceTo(contour[(i + 1) % contour.length]);
  const avgRadius = contour.reduce((sum, p) => sum + p.distanceTo(center), 0) / contour.length;
  return { z, contour, center, perimeter, avgRadius, islandCount };
}

function smoothSectionGaps(candidateSections) {
  return candidateSections.filter((section) => Number.isFinite(section.perimeter) && section.perimeter > 1);
}

function buildBranchTracks(candidateSections) {
  const tracks = [];
  let prevIslandCount = 0;
  let nextId = 1;
  for (let sectionIndex = 0; sectionIndex < candidateSections.length; sectionIndex += 1) {
    const section = candidateSections[sectionIndex];
    const contours = section.contours ?? [section];
    const usedTracks = new Set();
    const splitStarted = contours.length > 1 && prevIslandCount <= 1;
    for (const contourSection of contours) {
      let track = null;
      if (!splitStarted) track = nearestOpenTrack(tracks, contourSection, sectionIndex, usedTracks);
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
  const nextTracks = tracks
    .map((track) => ({ ...track, sections: trimToBranchRegion(track.sections) }))
    .filter((track) => track.sections.length >= 6);
  return normalizeBranchTracks(nextTracks);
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

function trimToBranchRegion(trackSections) {
  const branched = trackSections.filter((section) => section.islandCount > 1);
  if (sliceInfo.maxIslandCount > 1 && branched.length === 0) return [];
  return branched.length >= 6 ? branched : trackSections;
}

function normalizeBranchTracks(tracks) {
  const sorted = tracks
    .map((track) => {
      const centroidX = track.sections.reduce((sum, section) => sum + section.center.x, 0) / track.sections.length;
      const centroidY = track.sections.reduce((sum, section) => sum + section.center.y, 0) / track.sections.length;
      const avgPerimeter = track.sections.reduce((sum, section) => sum + section.perimeter, 0) / track.sections.length;
      const normalizedPerimeter = normalizedBranchPerimeter(track.sections);
      const zMin = Math.min(...track.sections.map((section) => section.z));
      const zMax = Math.max(...track.sections.map((section) => section.z));
      const length = zMax - zMin;
      const slenderness = length / Math.max(normalizedPerimeter, 1);
      return { ...track, centroidX, centroidY, avgPerimeter, normalizedPerimeter, zMin, zMax, length, slenderness };
    })
    .sort((a, b) => a.centroidX - b.centroidX);
  const fingerLike = sorted.length > 5 ? chooseFingerTracks(sorted) : sorted;
  return fingerLike.map((track, index) => ({
    ...track,
    id: `F${index + 1}`,
    label: fingerLike.length === 5 ? `Finger ${index + 1}` : `Branch ${index + 1}`,
  }));
}

function normalizedBranchPerimeter(trackSections) {
  const perimeters = trackSections
    .map((section) => section.perimeter)
    .filter((perimeter) => Number.isFinite(perimeter) && perimeter > 1)
    .sort((a, b) => a - b);
  if (perimeters.length === 0) return 1;
  const start = Math.floor(perimeters.length * 0.2);
  const end = Math.max(start + 1, Math.ceil(perimeters.length * 0.75));
  const stable = perimeters.slice(start, end);
  return stable[Math.floor(stable.length / 2)] ?? perimeters[Math.floor(perimeters.length / 2)];
}

function chooseFingerTracks(tracks) {
  const sortedByLength = [...tracks].sort((a, b) => b.length - a.length);
  const longest = sortedByLength[0];
  const ranked = tracks
    .filter((track) => track !== longest)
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

function serializePlan(plan) {
  return {
    ...plan,
    yarnPolylines: plan.yarnPolylines.map((polyline) => ({
      ...polyline,
      points: polyline.points.map(vector3ToJson),
      nodePoints: polyline.nodePoints.map(vector3ToJson),
    })),
    stats: JSON.parse(JSON.stringify(plan.stats)),
  };
}

function serializeBranchTracks(tracks) {
  return tracks.map((track) => ({
    ...track,
    sections: serializeSections(track.sections),
  }));
}

function serializeSections(items) {
  return items.map((section) => ({
    ...section,
    center: vector2ToJson(section.center),
    contour: section.contour.map(vector2ToJson),
    contours: section.contours?.map((contourSection) => ({
      ...contourSection,
      center: vector2ToJson(contourSection.center),
      contour: contourSection.contour.map(vector2ToJson),
    })),
  }));
}

function vector2ToJson(point) {
  return { x: point.x, y: point.y };
}

function vector3ToJson(point) {
  return { x: point.x, y: point.y, z: point.z };
}

function boxToJson(box) {
  return { min: vector3ToJson(box.min), max: vector3ToJson(box.max) };
}
