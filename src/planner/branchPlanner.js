import * as THREE from "three";
import { buildBranchGraph } from "./branchGraph.js";
import { analyzePlannerDensity } from "./densityAnalysis.js";
import { routeMeshEdgeAStar } from "./surfaceRouting.js";
import { buildConservedYarnTopology } from "./yarnTopology.js";

export function createBranchedBraidPlan({
  meshGraph,
  sections,
  branchTracks,
  carrierCount,
  braidAngleDeg = 45,
  pattern = "biaxial-1x1",
  debugRouteLimit = null,
} = {}) {
  const branchGraph = buildBranchGraph({ sections, branchTracks });
  const topology = buildConservedYarnTopology({ branchGraph, carrierCount });
  const routing = buildNodeRoutes({
    meshGraph,
    sections,
    branchGraph,
    topology,
    braidAngleDeg,
    pattern,
    routeLimit: debugRouteLimit ?? topology.stats.assignedYarnCount,
  });
  const density = analyzePlannerDensity({ branchGraph, topology, meshGraph, polylines: routing.polylines });

  return {
    version: "mesh-surface-conserved-topology-v1",
    branchGraph,
    topology,
    yarnPolylines: routing.polylines,
    carrierAssignments: [],
    debugOverlays: routing.overlays,
    warnings: [...density.warnings, ...routing.warnings],
    stats: {
      mesh: meshGraph?.stats ?? null,
      branchGraph: branchGraph.stats,
      topology: topology.stats,
      routing: routing.stats,
      density: density.stats,
    },
  };
}

function buildNodeRoutes({ meshGraph, sections, branchGraph, topology, braidAngleDeg, pattern, routeLimit }) {
  const warnings = [];
  const polylines = [];
  const routeCandidates = topologyRouteCandidates(branchGraph, topology, routeLimit);
  let patchFallbackCount = 0;
  let terminatedRouteCount = 0;
  const terminatedExamples = [];
  if (!meshGraph || routeCandidates.length === 0) {
    return {
      polylines,
      overlays: [],
      warnings,
      stats: { attemptedRouteCount: 0, routedPolylineCount: 0, failedRouteCount: 0, patchFallbackCount: 0 },
    };
  }

  for (const candidate of routeCandidates) {
    const totalParentSlots = Math.max(topology.stats.requestedYarnCount, 1);
    const branchSlotCount = Math.max(topology.quotas.get(candidate.branch.id) ?? candidate.branch.inletBoundary?.slotCount ?? 1, 1);
    const nodeSections = branchNodeEnvelopeSections(sections, branchGraph, candidate.branch);
    const targetParentSlot = branchTargetParentSlot(
      nodeSections[nodeSections.length - 1],
      candidate.branch,
      candidate.yarn.childSlot,
      branchSlotCount,
      totalParentSlots,
    );
    const nodeSlots = progressedNodeSlots(
      nodeSections,
      candidate.yarn.parentSlot,
      targetParentSlot,
      totalParentSlots,
      candidate.yarn.family === "clockwise" ? 1 : -1,
      braidAngleDeg,
      pattern,
    );
    const nodeEnvelopePoints = nodeSections
      .map((section, index) => sectionPointAtSlot(section, nodeSlots[index] ?? candidate.yarn.parentSlot, totalParentSlots))
      .map((point) => projectPointToMeshSurface(meshGraph, point, 5))
      .filter(Boolean);
    const startPoint =
      nodeEnvelopePoints[nodeEnvelopePoints.length - 1] ??
      boundaryPointAtSlot(branchGraph.root.outletBoundary, candidate.yarn.parentSlot, totalParentSlots);
    const endPoint = boundaryPointAtSlot(
      candidate.branch.inletBoundary,
      candidate.yarn.childSlot,
      branchSlotCount,
    );
    if (!startPoint || !endPoint) continue;

    const routeResult = routeWithinBranchPatch(
      meshGraph,
      branchGraph,
      candidate.branch,
      startPoint,
      endPoint,
      candidate.yarn,
      branchSlotCount,
    );
    const route = routeResult.route;
    if (routeResult.usedFallback) patchFallbackCount += 1;

    if (route.status !== "ok") {
      warnings.push(`Planner route ${candidate.yarn.yarnId} to ${candidate.branch.id} failed: ${route.status}.`);
      continue;
    }

    const transferLimit = branchTransferLengthLimit(candidate.branch);
    if (route.length > transferLimit) {
      terminatedRouteCount += 1;
      if (terminatedExamples.length < 6) {
        terminatedExamples.push(`${candidate.yarn.yarnId}->${candidate.branch.id} ${route.length.toFixed(1)} mm`);
      }
      continue;
    }

    const continuousPoints = buildContinuousPlannerPath({
      meshGraph,
      rootSections: branchGraph.root.sections,
      nodeEnvelopePoints,
      branch: candidate.branch,
      nodePoints: route.points,
      yarn: candidate.yarn,
      totalParentSlots,
      branchSlots: branchSlotCount,
      braidAngleDeg,
      pattern,
    });

    const maxDepositedSegment = maxSegmentLength(continuousPoints);
    const maxDepositedSegmentLimit = 24;
    if (maxDepositedSegment > maxDepositedSegmentLimit) {
      terminatedRouteCount += 1;
      if (terminatedExamples.length < 6) {
        terminatedExamples.push(`${candidate.yarn.yarnId}->${candidate.branch.id} segment ${maxDepositedSegment.toFixed(1)} mm`);
      }
      continue;
    }

    polylines.push({
      id: `planner-${candidate.yarn.yarnId}`,
      yarnId: candidate.yarn.yarnId,
      family: candidate.yarn.family,
      branchId: candidate.branch.id,
      childSlot: candidate.yarn.childSlot,
      parentSlot: candidate.yarn.parentSlot,
      parentPhase: candidate.yarn.parentSlot / Math.max(topology.stats.requestedYarnCount, 1),
      childPhase: candidate.yarn.childSlot / Math.max(topology.quotas.get(candidate.branch.id) ?? 1, 1),
      role: "continuous-surface-route",
      points: continuousPoints,
      nodePoints: route.points,
      length: polylineLength(continuousPoints),
      nodeLength: route.length,
      status: route.status,
      usedFallbackPatch: routeResult.usedFallback,
    });
  }

  if (patchFallbackCount > 0) {
    warnings.push(`${patchFallbackCount} planner node routes needed a loose z-band fallback after the branch patch filter failed.`);
  }
  if (terminatedRouteCount > 0) {
    warnings.push(
      `${terminatedRouteCount} yarns were terminated instead of being pulled as long loose transfer strands${terminatedExamples.length ? ` (${terminatedExamples.join(", ")})` : ""}.`,
    );
  }

  return {
    polylines,
    overlays: polylines.map((polyline) => ({ type: "polyline", id: polyline.id, yarnId: polyline.yarnId })),
    warnings,
    stats: {
      attemptedRouteCount: routeCandidates.length,
      routedPolylineCount: polylines.length,
      failedRouteCount: routeCandidates.length - polylines.length - terminatedRouteCount,
      terminatedRouteCount,
      patchFallbackCount,
      averageRouteLength:
        polylines.length > 0 ? polylines.reduce((sum, polyline) => sum + polyline.length, 0) / polylines.length : 0,
    },
  };
}

function branchNodeEnvelopeSections(sections, branchGraph, branch) {
  const nodeSections = branchGraph.node.sections ?? [];
  const nodeEndZ = branchGraph.node.zRange?.[1] ?? nodeSections[nodeSections.length - 1]?.z ?? branch.zRange?.[0] ?? 0;
  const branchStartZ = branch.inletBoundary?.z ?? branch.zRange?.[0] ?? nodeEndZ;
  const branchSpecificEnvelope = (sections ?? [])
    .filter((section) => section.z > nodeEndZ + 1e-6 && section.z < branchStartZ - 1e-6)
    .map(routingSectionFromSection);
  return dedupeSectionsByZ([...nodeSections, ...branchSpecificEnvelope]).sort((a, b) => a.z - b.z);
}

function dedupeSectionsByZ(sections) {
  const byZ = new Map();
  for (const section of sections) {
    byZ.set((section.z ?? 0).toFixed(6), section);
  }
  return [...byZ.values()];
}

function branchTargetParentSlot(section, branch, childSlot, branchSlotCount, parentSlotCount) {
  if (!section?.contour?.length || !branch?.inletBoundary?.center) return childSlot;
  const routingSection = routingSectionFromSection(section);
  const anchorSlot = slotNearestPoint(routingSection, branch.inletBoundary.center, parentSlotCount);
  const centeredChildSlot = childSlot - (branchSlotCount - 1) / 2;
  return anchorSlot + centeredChildSlot;
}

function slotNearestPoint(section, point, slotCount) {
  const contour = section.contour ?? [];
  const perimeter = Math.max(section.perimeter ?? contourPerimeter(contour), 1);
  let walked = 0;
  let best = { distanceSq: Infinity, arc: 0 };
  for (let i = 0; i < contour.length; i += 1) {
    const a = contour[i];
    const b = contour[(i + 1) % contour.length];
    const length = a.distanceTo(b);
    const t = closestSegmentT2D(a, b, point);
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    const distanceSq = (point.x - x) ** 2 + (point.y - y) ** 2;
    if (distanceSq < best.distanceSq) {
      best = { distanceSq, arc: walked + length * t };
    }
    walked += length;
  }
  return (best.arc / perimeter) * slotCount;
}

function closestSegmentT2D(a, b, point) {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lengthSq = vx * vx + vy * vy;
  if (lengthSq <= 1e-8) return 0;
  return Math.max(0, Math.min(1, ((point.x - a.x) * vx + (point.y - a.y) * vy) / lengthSq));
}

function buildContinuousPlannerPath({
  meshGraph,
  rootSections,
  nodeEnvelopePoints,
  branch,
  nodePoints,
  yarn,
  totalParentSlots,
  branchSlots,
  braidAngleDeg,
  pattern,
}) {
  const direction = yarn.family === "clockwise" ? 1 : -1;
  const rootSlots = progressedRootSlots(rootSections ?? [], yarn.parentSlot, totalParentSlots, direction, braidAngleDeg, pattern);
  const branchSlotsAtSections = progressedBranchSlots(
    branch.sections ?? [],
    yarn.childSlot,
    branchSlots,
    direction,
    braidAngleDeg,
    pattern,
  );
  const rootPoints = (rootSections ?? [])
    .map((section, index) => sectionPointAtSlot(section, rootSlots[index] ?? yarn.parentSlot, totalParentSlots))
    .map((point) => projectPointToMeshSurface(meshGraph, point, 4))
    .filter(Boolean);
  const branchPoints = (branch.sections ?? [])
    .map((section, index) => sectionPointAtSlot(section, branchSlotsAtSections[index] ?? yarn.childSlot, branchSlots))
    .map((point) => projectPointToMeshSurface(meshGraph, point, 4))
    .filter(Boolean);
  return densifyProjectedPath(meshGraph, dedupeSequentialPoints([...rootPoints, ...(nodeEnvelopePoints ?? []), ...nodePoints, ...branchPoints]), 7.5);
}

function progressedNodeSlots(sections, parentSlot, targetParentSlot, parentSlotCount, direction, braidAngleDeg, pattern) {
  if (sections.length === 0) return [];
  const slots = [];
  let progressed = parentSlot;
  const transferStart = 0.68;
  for (let i = 0; i < sections.length; i += 1) {
    if (i > 0) progressed += slotStep(sections[i - 1], sections[i], parentSlotCount, direction, braidAngleDeg, pattern);
    const rawMix = sections.length <= 1 ? 1 : i / (sections.length - 1);
    const mix = smoothstep01((rawMix - transferStart) / Math.max(1 - transferStart, 1e-6));
    slots.push(circularSlotLerp(progressed, targetParentSlot, mix, parentSlotCount));
  }
  return slots;
}

function progressedRootSlots(sections, outletSlot, slotCount, direction, braidAngleDeg, pattern) {
  if (sections.length === 0) return [];
  const slots = Array(sections.length);
  slots[sections.length - 1] = outletSlot;
  for (let i = sections.length - 2; i >= 0; i -= 1) {
    slots[i] = slots[i + 1] - slotStep(sections[i], sections[i + 1], slotCount, direction, braidAngleDeg, pattern);
  }
  return slots;
}

function progressedBranchSlots(sections, inletSlot, slotCount, direction, braidAngleDeg, pattern) {
  if (sections.length === 0) return [];
  const slots = Array(sections.length);
  slots[0] = inletSlot;
  for (let i = 1; i < sections.length; i += 1) {
    slots[i] = slots[i - 1] + slotStep(sections[i - 1], sections[i], slotCount, direction, braidAngleDeg, pattern);
  }
  return slots;
}

function slotStep(previous, next, slotCount, direction, braidAngleDeg, pattern) {
  const dz = next.z - previous.z;
  const perimeter = Math.max(((previous.perimeter ?? 1) + (next.perimeter ?? 1)) / 2, 1);
  const tanAngle = Math.tan(THREE.MathUtils.degToRad(braidAngleDeg));
  return direction * patternStepMultiplier(pattern) * ((dz * tanAngle) / perimeter) * slotCount;
}

function patternStepMultiplier(pattern) {
  return pattern === "biaxial-2x2" ? 0.72 : 1;
}

function circularSlotLerp(from, to, t, slotCount) {
  const delta = ((((to - from) % slotCount) + slotCount + slotCount / 2) % slotCount) - slotCount / 2;
  return from + delta * Math.max(0, Math.min(1, t));
}

function smoothstep01(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

function projectPointToMeshVertex(meshGraph, point, zBand) {
  if (!meshGraph || !point) return point;
  const projected = meshGraph.nearestVertex(point, (vertexIndex, graph) => {
    const vertex = graph.vertices[vertexIndex];
    return Math.abs(vertex.z - point.z) <= zBand;
  });
  return projected?.point?.clone() ?? point;
}

function projectPointToMeshSurface(meshGraph, point, zBand) {
  if (!meshGraph || !point) return point;
  const projected = meshGraph.nearestSurfacePoint(point, (face) => Math.abs(face.center.z - point.z) <= zBand);
  return projected?.point?.clone() ?? projectPointToMeshVertex(meshGraph, point, zBand);
}

function sectionPointAtSlot(section, slot, slotCount) {
  if (!section?.contour?.length) return null;
  const routingSection = routingSectionFromSection(section);
  const contour = routingSection.contour;
  const perimeter = Math.max(routingSection.perimeter ?? 0, 1);
  const target = wrap01(slot / Math.max(slotCount, 1)) * perimeter;
  let walked = 0;

  for (let i = 0; i < contour.length; i += 1) {
    const a = contour[i];
    const b = contour[(i + 1) % contour.length];
    const distance = a.distanceTo(b);
    if (walked + distance >= target) {
      const t = (target - walked) / Math.max(distance, 1e-6);
      return vector3Lerp2D(a, b, section.z, t);
    }
    walked += distance;
  }

  return vector3Lerp2D(contour[0], contour[0], section.z, 0);
}

function routingSectionFromSection(section) {
  const contours = section.contours ?? [];
  if (contours.length <= 1) return section;
  const contour = convexHull(contours.flatMap((item) => item.contour));
  return {
    ...section,
    contour,
    perimeter: contourPerimeter(contour),
  };
}

function contourPerimeter(contour) {
  let perimeter = 0;
  for (let i = 0; i < contour.length; i += 1) perimeter += contour[i].distanceTo(contour[(i + 1) % contour.length]);
  return perimeter;
}

function convexHull(points) {
  const unique = dedupe2DPoints(points, 0.01).sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  if (unique.length <= 3) return unique;

  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const point of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper = [];
  for (let i = unique.length - 1; i >= 0; i -= 1) {
    const point = unique[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) upper.pop();
    upper.push(point);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function dedupe2DPoints(points, precision) {
  const unique = [];
  const seen = new Set();
  for (const point of points) {
    const key = `${Math.round(point.x / precision)},${Math.round(point.y / precision)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(point);
  }
  return unique;
}

function vector3Lerp2D(a, b, z, t) {
  const point = a.clone().lerp(b, t);
  return new THREE.Vector3(point.x, point.y, z);
}

function dedupeSequentialPoints(points) {
  const out = [];
  for (const point of points) {
    const previous = out[out.length - 1];
    if (!previous || previous.distanceToSquared(point) > 1e-8) out.push(point);
  }
  return out;
}

function densifyProjectedPath(meshGraph, points, maxSegmentLength) {
  if (!meshGraph || points.length < 2) return points;
  let dense = [points[0]];
  for (let i = 1; i < points.length; i += 1) {
    const previous = dense[dense.length - 1];
    const target = points[i];
    const distance = previous.distanceTo(target);
    const steps = Math.max(1, Math.ceil(distance / maxSegmentLength));
    for (let step = 1; step <= steps; step += 1) {
      const raw = previous.clone().lerp(target, step / steps);
      dense.push(projectPointToMeshSurface(meshGraph, raw, Math.max(5, Math.abs(target.z - previous.z) / steps + 2)));
    }
  }
  dense = dedupeSequentialPoints(dense);
  for (let pass = 0; pass < 2; pass += 1) {
    dense = splitRemainingLongSegments(meshGraph, dense, maxSegmentLength);
  }
  return dedupeSequentialPoints(dense);
}

function splitRemainingLongSegments(meshGraph, points, maxSegmentLength) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i += 1) {
    const previous = out[out.length - 1];
    const target = points[i];
    const distance = previous.distanceTo(target);
    if (distance <= maxSegmentLength) {
      out.push(target);
      continue;
    }
    const steps = Math.ceil(distance / maxSegmentLength);
    for (let step = 1; step <= steps; step += 1) {
      const raw = previous.clone().lerp(target, step / steps);
      out.push(projectPointToMeshSurface(meshGraph, raw, Math.max(5, Math.abs(target.z - previous.z) / steps + 2)));
    }
  }
  return dedupeSequentialPoints(out);
}

function polylineLength(points) {
  let length = 0;
  for (let i = 1; i < points.length; i += 1) length += points[i - 1].distanceTo(points[i]);
  return length;
}

function maxSegmentLength(points) {
  let longest = 0;
  for (let i = 1; i < points.length; i += 1) {
    longest = Math.max(longest, points[i - 1].distanceTo(points[i]));
  }
  return longest;
}

function routeWithinBranchPatch(meshGraph, branchGraph, branch, startPoint, endPoint, yarn, branchSlotCount) {
  const patchFilter = branchPatchVertexFilter(branchGraph, branch, startPoint, endPoint);
  const waypoint = laneWaypoint(meshGraph, branchGraph, branch, startPoint, endPoint, yarn, branchSlotCount, patchFilter);
  const patchRoute = waypoint
    ? routeViaWaypoint(meshGraph, startPoint, waypoint, endPoint, patchFilter, 70000)
    : routeMeshEdgeAStar(meshGraph, startPoint, endPoint, {
        maxVisited: 70000,
        vertexFilter: patchFilter,
      });
  if (patchRoute.status === "ok") return { route: patchRoute, usedFallback: false };

  const looseRoute = routeMeshEdgeAStar(meshGraph, startPoint, endPoint, {
    maxVisited: 90000,
    vertexFilter: looseNodeVertexFilter(startPoint, endPoint),
  });
  return { route: looseRoute, usedFallback: looseRoute.status === "ok" };
}

function branchTransferLengthLimit(branch) {
  const radius = Math.max(branch.inletBoundary?.avgRadius ?? 1, branch.averagePerimeter / (Math.PI * 2), 1);
  return Math.max(radius * 10, branch.averagePerimeter * 1.6, 110);
}

function routeViaWaypoint(meshGraph, startPoint, waypoint, endPoint, vertexFilter, maxVisited) {
  const first = routeMeshEdgeAStar(meshGraph, startPoint, waypoint, { maxVisited, vertexFilter });
  if (first.status !== "ok") return first;
  const second = routeMeshEdgeAStar(meshGraph, waypoint, endPoint, { maxVisited, vertexFilter });
  if (second.status !== "ok") return second;
  const points = first.points.concat(second.points.slice(1));
  return {
    status: "ok",
    points,
    vertexPath: first.vertexPath.concat(second.vertexPath.slice(1)),
    length: polylineLength(points),
  };
}

function laneWaypoint(meshGraph, branchGraph, branch, startPoint, endPoint, yarn, branchSlotCount, patchFilter) {
  const rootCenter = branchGraph.root.outletBoundary?.center ?? startPoint;
  const branchCenter = branch.inletBoundary?.center ?? endPoint;
  const axisX = branchCenter.x - rootCenter.x;
  const axisY = branchCenter.y - rootCenter.y;
  const axisLength = Math.hypot(axisX, axisY);
  if (axisLength <= 1e-6) return null;

  const nx = -axisY / axisLength;
  const ny = axisX / axisLength;
  const lane = ((yarn.childSlot + 0.5) / Math.max(branchSlotCount, 1) - 0.5) * 2;
  const familyShift = yarn.family === "clockwise" ? -0.35 : 0.35;
  const spread = Math.max(branch.inletBoundary?.avgRadius ?? 1, branch.averagePerimeter / (Math.PI * 2), 1) * 0.9;
  const raw = new THREE.Vector3(
    (startPoint.x + endPoint.x) * 0.5 + nx * (lane + familyShift) * spread,
    (startPoint.y + endPoint.y) * 0.5 + ny * (lane + familyShift) * spread,
    (startPoint.z + endPoint.z) * 0.5,
  );
  return meshGraph.nearestVertex(raw, patchFilter)?.point?.clone() ?? null;
}

function branchPatchVertexFilter(branchGraph, branch, startPoint, endPoint) {
  const rootBoundary = branchGraph.root.outletBoundary;
  const rootCenter = rootBoundary?.center ?? startPoint;
  const branchCenter = branch.inletBoundary?.center ?? endPoint;
  const rootRadius = rootBoundary?.avgRadius ?? 1;
  const branchRadius = branch.inletBoundary?.avgRadius ?? branch.averagePerimeter / (Math.PI * 2);
  const corridorRadius = Math.max(rootRadius, branchRadius, branch.averagePerimeter / (Math.PI * 2), 1) * 1.35 + 18;
  const zMin = Math.min(startPoint.z, endPoint.z, branchGraph.node.zRange?.[0] ?? startPoint.z) - 10;
  const zMax = Math.max(startPoint.z, endPoint.z, branchGraph.node.zRange?.[1] ?? endPoint.z) + 10;

  return (vertexIndex, graph) => {
    const point = graph.vertices[vertexIndex];
    if (point.z < zMin || point.z > zMax) return false;
    return distancePointToSegmentXY(point, rootCenter, branchCenter) <= corridorRadius;
  };
}

function looseNodeVertexFilter(startPoint, endPoint) {
  const zMin = Math.min(startPoint.z, endPoint.z) - 12;
  const zMax = Math.max(startPoint.z, endPoint.z) + 12;
  return (vertexIndex, graph) => {
    const point = graph.vertices[vertexIndex];
    return point.z >= zMin && point.z <= zMax;
  };
}

function distancePointToSegmentXY(point, start, end) {
  const vx = end.x - start.x;
  const vy = end.y - start.y;
  const wx = point.x - start.x;
  const wy = point.y - start.y;
  const lengthSq = vx * vx + vy * vy;
  if (lengthSq <= 1e-8) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / lengthSq));
  const x = start.x + vx * t;
  const y = start.y + vy * t;
  return Math.hypot(point.x - x, point.y - y);
}

function topologyRouteCandidates(branchGraph, topology, routeLimit) {
  const branchById = new Map(branchGraph.branches.map((branch) => [branch.id, branch]));
  const routes = [];
  const yarns = [...topology.yarns].sort((a, b) => a.parentSlot - b.parentSlot);
  for (const yarn of yarns) {
    if (routes.length >= routeLimit) break;
    const branch = branchById.get(yarn.childBranchId);
    if (branch) routes.push({ branch, yarn });
  }
  return routes;
}

function boundaryPointAtSlot(boundary, slot, slotCount) {
  if (!boundary?.contour?.length || !Number.isFinite(slot)) return null;
  const contour = boundary.contour;
  const perimeter = Math.max(boundary.perimeter ?? 0, 1);
  const target = wrap01(slot / Math.max(slotCount, 1)) * perimeter;
  let walked = 0;

  for (let i = 0; i < contour.length; i += 1) {
    const a = contour[i];
    const b = contour[(i + 1) % contour.length];
    const distance = a.distanceTo(b);
    if (walked + distance >= target) {
      const t = (target - walked) / Math.max(distance, 1e-6);
      return a.clone().lerp(b, t);
    }
    walked += distance;
  }

  return contour[0].clone();
}

function wrap01(value) {
  return ((value % 1) + 1) % 1;
}
