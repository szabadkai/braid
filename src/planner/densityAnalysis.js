export function analyzePlannerDensity({ branchGraph, topology, meshGraph, polylines = [] } = {}) {
  const warnings = [];
  const routeStats = analyzeRoutedPolylines(polylines);
  const braidedCoverage = analyzeBraidedCoverage(branchGraph, polylines);
  const stats = {
    meshBoundaryEdgeCount: meshGraph?.stats?.boundaryEdgeCount ?? 0,
    nonManifoldEdgeCount: meshGraph?.stats?.nonManifoldEdgeCount ?? 0,
    unassignedYarnCount: topology?.stats?.unassignedYarnCount ?? 0,
    branchCount: branchGraph?.branches?.length ?? 0,
    ...routeStats,
    ...braidedCoverage,
  };

  if (stats.meshBoundaryEdgeCount > 0) {
    warnings.push(`${stats.meshBoundaryEdgeCount} boundary mesh edges detected; surface routing may leak across STL holes.`);
  }
  if (stats.nonManifoldEdgeCount > 0) {
    warnings.push(`${stats.nonManifoldEdgeCount} non-manifold mesh edges detected; geodesic routing needs cleanup or patch constraints.`);
  }
  if (stats.unassignedYarnCount > 0) {
    warnings.push(`${stats.unassignedYarnCount} requested yarns are not assigned to a conserved branch topology.`);
  }
  if (stats.branchCount === 0) {
    warnings.push("No branch outlets were detected for conserved topology planning.");
  }
  if (stats.unsupportedSpanCount > 0) {
    warnings.push(`${stats.unsupportedSpanCount} planner path spans exceed the unsupported-span limit; inspect low-density transfer areas.`);
  }
  if (stats.minimumRouteSpacing !== null && stats.minimumRouteSpacing < 1.2) {
    warnings.push(`Planner same-family routes have ${stats.minimumRouteSpacing.toFixed(1)} mm minimum sampled spacing; lane spacing may be overpacked.`);
  }
  if (stats.sampledCrossingCount > 0) {
    warnings.push(`${stats.sampledCrossingCount} sampled opposite-family crossings are tighter than 1.2 mm.`);
  }
  if (stats.singleStrandOnlyPercent > 5) {
    warnings.push(
      `${stats.singleStrandOnlyPercent.toFixed(0)}% of sampled contour cells only have single-family yarn; those areas are not counted as braided coverage.`,
    );
  }
  if (stats.worstBraidedCoveragePercent !== null && stats.worstBraidedCoveragePercent < 70) {
    warnings.push(
      `Weakest sampled section has ${stats.worstBraidedCoveragePercent.toFixed(0)}% braided coverage; single strands alone do not count as covered.`,
    );
  }

  return { stats, warnings };
}

function analyzeRoutedPolylines(polylines) {
  const unsupportedSpanLimitMm = 18;
  let unsupportedSpanCount = 0;
  let maxSegmentLength = 0;
  let totalLength = 0;

  for (const polyline of polylines) {
    totalLength += polyline.length ?? 0;
    for (let i = 1; i < polyline.points.length; i += 1) {
      const length = polyline.points[i - 1].distanceTo(polyline.points[i]);
      maxSegmentLength = Math.max(maxSegmentLength, length);
      if (length > unsupportedSpanLimitMm) unsupportedSpanCount += 1;
    }
  }

  const spacing = sampledSpacing(polylines);
  return {
    routedPolylineCount: polylines.length,
    averagePolylineLength: polylines.length ? totalLength / polylines.length : 0,
    maxSegmentLength,
    unsupportedSpanLimitMm,
    unsupportedSpanCount,
    minimumRouteSpacing: spacing.minimumSameFamilySpacing,
    minimumOppositeFamilySpacing: spacing.minimumOppositeFamilySpacing,
    sampledCrossingCount: spacing.sampledCrossingCount,
  };
}

function sampledSpacing(polylines) {
  const samplesByBranch = new Map();
  for (const polyline of polylines) {
    if (!samplesByBranch.has(polyline.branchId)) samplesByBranch.set(polyline.branchId, []);
    samplesByBranch.get(polyline.branchId).push({
      family: polyline.family,
      samples: samplePolyline(polyline.points, 0.5),
    });
  }

  let minimumSameFamilySpacing = Infinity;
  let minimumOppositeFamilySpacing = Infinity;
  let sampledCrossingCount = 0;
  for (const records of samplesByBranch.values()) {
    for (let i = 0; i < records.length; i += 1) {
      for (let j = i + 1; j < records.length; j += 1) {
        const a = records[i];
        const b = records[j];
        const count = Math.min(a.samples.length, b.samples.length);
        for (let k = 0; k < count; k += 1) {
          const spacing = a.samples[k].distanceTo(b.samples[k]);
          if (a.family === b.family) {
            minimumSameFamilySpacing = Math.min(minimumSameFamilySpacing, spacing);
          } else {
            minimumOppositeFamilySpacing = Math.min(minimumOppositeFamilySpacing, spacing);
            if (spacing < 1.2) sampledCrossingCount += 1;
          }
        }
      }
    }
  }

  return {
    minimumSameFamilySpacing: Number.isFinite(minimumSameFamilySpacing) ? minimumSameFamilySpacing : null,
    minimumOppositeFamilySpacing: Number.isFinite(minimumOppositeFamilySpacing) ? minimumOppositeFamilySpacing : null,
    sampledCrossingCount,
  };
}

function samplePolyline(points, fraction) {
  if (points.length === 0) return [];
  if (points.length === 1) return [points[0]];
  const sampleCount = 7;
  return Array.from({ length: sampleCount }, (_, index) => pointAtPolylineFraction(points, index / (sampleCount - 1 || 1) * fraction + (1 - fraction) * 0.5));
}

function pointAtPolylineFraction(points, fraction) {
  const clamped = Math.max(0, Math.min(1, fraction));
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += points[i - 1].distanceTo(points[i]);
  const target = total * clamped;
  let walked = 0;
  for (let i = 1; i < points.length; i += 1) {
    const segment = points[i - 1].distanceTo(points[i]);
    if (walked + segment >= target) {
      return points[i - 1].clone().lerp(points[i], (target - walked) / Math.max(segment, 1e-6));
    }
    walked += segment;
  }
  return points[points.length - 1];
}

function analyzeBraidedCoverage(branchGraph, polylines) {
  const sections = coverageSections(branchGraph);
  const binCount = 36;
  let braidedBins = 0;
  let singleFamilyBins = 0;
  let emptyBins = 0;
  let sampledSectionCount = 0;
  let worstBraidedCoveragePercent = Infinity;

  for (const section of sections) {
    if (!section?.contour?.length || section.contour.length < 3) continue;
    const bins = Array.from({ length: binCount }, () => ({ clockwise: 0, counterClockwise: 0 }));
    const perimeter = contourPerimeter(section.contour);
    if (perimeter <= 1e-6) continue;

    for (const polyline of polylines) {
      if (!polylineAppliesToSection(polyline, section)) continue;
      const hits = pointsAtZ(polyline.points, section.z, Math.max(section.avgRadius ?? 1, 1) * 0.55);
      for (const hit of hits) {
        const bin = contourBin(section.contour, perimeter, hit, binCount);
        if (bin === null) continue;
        bins[bin][polyline.family] += 1;
        bins[(bin + binCount - 1) % binCount][polyline.family] += 0.35;
        bins[(bin + 1) % binCount][polyline.family] += 0.35;
      }
    }

    let sectionBraided = 0;
    for (const bin of bins) {
      const hasClockwise = bin.clockwise > 0;
      const hasCounterClockwise = bin.counterClockwise > 0;
      if (hasClockwise && hasCounterClockwise) {
        braidedBins += 1;
        sectionBraided += 1;
      } else if (hasClockwise || hasCounterClockwise) {
        singleFamilyBins += 1;
      } else {
        emptyBins += 1;
      }
    }
    sampledSectionCount += 1;
    worstBraidedCoveragePercent = Math.min(worstBraidedCoveragePercent, (sectionBraided * 100) / binCount);
  }

  const totalBins = braidedBins + singleFamilyBins + emptyBins;
  return {
    braidedCoveragePercent: totalBins > 0 ? (braidedBins * 100) / totalBins : 0,
    singleStrandOnlyPercent: totalBins > 0 ? (singleFamilyBins * 100) / totalBins : 0,
    uncoveredCellPercent: totalBins > 0 ? (emptyBins * 100) / totalBins : 0,
    sampledCoverageSectionCount: sampledSectionCount,
    worstBraidedCoveragePercent: Number.isFinite(worstBraidedCoveragePercent) ? worstBraidedCoveragePercent : null,
  };
}

function coverageSections(branchGraph) {
  const sections = [];
  sections.push(...sampleEvery(branchGraph?.root?.sections ?? [], 3).map((section) => ({ ...section, coverageRegion: "root" })));
  sections.push(...sampleEvery(branchGraph?.node?.sections ?? [], 2).map((section) => ({ ...section, coverageRegion: "node" })));
  for (const branch of branchGraph?.branches ?? []) {
    sections.push(...sampleEvery(branch.sections ?? [], 3).map((section) => ({ ...section, coverageRegion: branch.id })));
  }
  return sections;
}

function sampleEvery(items, every) {
  return items.filter((_, index) => index % every === 0 || index === items.length - 1);
}

function polylineAppliesToSection(polyline, section) {
  if (section.coverageRegion === "root" || section.coverageRegion === "node") return true;
  return polyline.branchId === section.coverageRegion;
}

function pointsAtZ(points, z, tolerance) {
  const hits = [];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const minZ = Math.min(a.z, b.z) - tolerance;
    const maxZ = Math.max(a.z, b.z) + tolerance;
    if (z < minZ || z > maxZ) continue;
    const dz = b.z - a.z;
    if (Math.abs(dz) <= 1e-6) {
      if (Math.abs(a.z - z) <= tolerance) hits.push(a);
      continue;
    }
    const t = (z - a.z) / dz;
    if (t < -0.15 || t > 1.15) continue;
    hits.push(interpolatePoint(a, b, Math.max(0, Math.min(1, t))));
  }
  return hits;
}

function contourBin(contour, perimeter, point, binCount) {
  let walked = 0;
  let best = null;
  for (let i = 0; i < contour.length; i += 1) {
    const a = contour[i];
    const b = contour[(i + 1) % contour.length];
    const length = distance2D(a, b);
    const t = closestSegmentT(a, b, point);
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    const distanceSq = (point.x - x) ** 2 + (point.y - y) ** 2;
    if (!best || distanceSq < best.distanceSq) {
      best = { distanceSq, arc: walked + length * t };
    }
    walked += length;
  }
  if (!best) return null;
  return Math.max(0, Math.min(binCount - 1, Math.floor((best.arc / Math.max(perimeter, 1e-6)) * binCount)));
}

function contourPerimeter(contour) {
  let perimeter = 0;
  for (let i = 0; i < contour.length; i += 1) perimeter += distance2D(contour[i], contour[(i + 1) % contour.length]);
  return perimeter;
}

function closestSegmentT(a, b, point) {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lengthSq = vx * vx + vy * vy;
  if (lengthSq <= 1e-8) return 0;
  return Math.max(0, Math.min(1, ((point.x - a.x) * vx + (point.y - a.y) * vy) / lengthSq));
}

function distance2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function interpolatePoint(a, b, t) {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}
