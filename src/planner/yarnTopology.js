export function buildConservedYarnTopology({ branchGraph, carrierCount = 0 } = {}) {
  const branches = branchGraph?.branches ?? [];
  const totalYarns = Math.max(0, Math.floor(carrierCount / 2) * 2);
  const totalPairs = Math.floor(totalYarns / 2);
  const familyCounts = {
    clockwise: Math.floor(totalYarns / 2),
    counterClockwise: totalYarns - Math.floor(totalYarns / 2),
  };
  const quotas = allocateContiguousBranchQuotas(branches, totalYarns);
  const yarns = [];
  const usedPairs = new Set();

  for (const branch of branchesSortedByQuota(branches, quotas)) {
    const branchQuota = quotas.get(branch.id) ?? 0;
    const familyQuota = Math.floor(branchQuota / 2);
    const candidatePairs = nearestRootPairsForBranch(branchGraph, branch, totalPairs);
    let local = 0;
    for (const pairIndex of candidatePairs) {
      if (local >= familyQuota) break;
      if (usedPairs.has(pairIndex)) continue;
      usedPairs.add(pairIndex);
      for (const family of ["clockwise", "counterClockwise"]) {
        const isClockwise = family === "clockwise";
        const parentSlot = pairIndex * 2 + (isClockwise ? 0 : 1);
        yarns.push({
          yarnId: `Y${String(parentSlot + 1).padStart(3, "0")}`,
          family,
          parentSlot,
          parentSlotRange: [isClockwise ? 0 : 1, Math.max(totalYarns - (isClockwise ? 2 : 1), 0)],
          childBranchId: branch.id,
          childBranchLabel: branch.label,
          childSlot: local * 2 + (isClockwise ? 0 : 1),
          nodeCrossingRole: "conserved-transfer",
          terminated: false,
        });
      }
      local += 1;
    }
  }

  const terminatedPairs = [];
  for (let pairIndex = 0; pairIndex < totalPairs; pairIndex += 1) {
    if (!usedPairs.has(pairIndex)) terminatedPairs.push(pairIndex);
  }

  return {
    yarns: yarns.sort((a, b) => a.parentSlot - b.parentSlot),
    quotas,
    terminatedPairs,
    stats: {
      requestedYarnCount: totalYarns,
      assignedYarnCount: yarns.length,
      unassignedYarnCount: Math.max(0, totalYarns - yarns.length),
      branchCount: branches.length,
      conserved: yarns.length === totalYarns,
      rootFamilyInterleaved: true,
      localityAssigned: true,
      terminatedYarnCount: terminatedPairs.length * 2,
    },
  };
}

function branchesSortedByQuota(branches, quotas) {
  return [...branches].sort((a, b) => (quotas.get(b.id) ?? 0) - (quotas.get(a.id) ?? 0));
}

function nearestRootPairsForBranch(branchGraph, branch, totalPairs) {
  const allPairs = Array.from({ length: totalPairs }, (_, index) => index);
  if (totalPairs <= 0) return allPairs;
  const rootBoundary = branchGraph?.root?.outletBoundary;
  const anchor = branch?.inletBoundary?.center;
  if (!rootBoundary?.contour?.length || !anchor) return allPairs;
  const anchorSlot = slotNearestPoint(rootBoundary, anchor, totalPairs * 2);
  const anchorPair = anchorSlot / 2;
  return allPairs.sort((a, b) => circularDistance(a, anchorPair, totalPairs) - circularDistance(b, anchorPair, totalPairs));
}

function slotNearestPoint(boundary, point, slotCount) {
  const contour = boundary.contour ?? [];
  const perimeter = Math.max(boundary.perimeter ?? contourPerimeter(contour), 1);
  let walked = 0;
  let best = { distanceSq: Infinity, arc: 0 };
  for (let i = 0; i < contour.length; i += 1) {
    const a = contour[i];
    const b = contour[(i + 1) % contour.length];
    const length = distance2D(a, b);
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

function circularDistance(slot, target, slotCount) {
  const wrapped = (((slot - target) % slotCount) + slotCount + slotCount / 2) % slotCount;
  return Math.abs(wrapped - slotCount / 2);
}

function contourPerimeter(contour) {
  let perimeter = 0;
  for (let i = 0; i < contour.length; i += 1) perimeter += distance2D(contour[i], contour[(i + 1) % contour.length]);
  return perimeter;
}

function closestSegmentT2D(a, b, point) {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lengthSq = vx * vx + vy * vy;
  if (lengthSq <= 1e-8) return 0;
  return Math.max(0, Math.min(1, ((point.x - a.x) * vx + (point.y - a.y) * vy) / lengthSq));
}

function distance2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function allocateContiguousBranchQuotas(branches, totalYarns) {
  const quotas = new Map();
  if (!branches.length || totalYarns <= 0) return quotas;

  const evenTotal = Math.floor(totalYarns / 2) * 2;
  const totalPerimeter = branches.reduce((sum, branch) => sum + Math.max(branch.averagePerimeter ?? 1, 1), 0);
  let assigned = 0;

  for (const branch of branches) {
    const rawShare = (evenTotal * Math.max(branch.averagePerimeter ?? 1, 1)) / Math.max(totalPerimeter, 1);
    const quota = Math.max(2, Math.round(rawShare / 2) * 2);
    quotas.set(branch.id, quota);
    assigned += quota;
  }

  while (assigned > evenTotal) {
    const candidate = [...branches]
      .filter((branch) => (quotas.get(branch.id) ?? 0) > 2)
      .sort((a, b) => (quotas.get(b.id) ?? 0) - (quotas.get(a.id) ?? 0))[0];
    if (!candidate) break;
    quotas.set(candidate.id, (quotas.get(candidate.id) ?? 0) - 2);
    assigned -= 2;
  }

  while (assigned + 2 <= evenTotal) {
    const candidate = [...branches].sort(
      (a, b) =>
        Math.max(a.averagePerimeter ?? 1, 1) / Math.max(quotas.get(a.id) ?? 1, 1) -
        Math.max(b.averagePerimeter ?? 1, 1) / Math.max(quotas.get(b.id) ?? 1, 1),
    )[branches.length - 1];
    quotas.set(candidate.id, (quotas.get(candidate.id) ?? 0) + 2);
    assigned += 2;
  }

  return quotas;
}
