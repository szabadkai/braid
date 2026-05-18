import * as THREE from "three";

export function buildBranchGraph({ sections = [], branchTracks = [] } = {}) {
  const orderedSections = [...sections].sort((a, b) => a.z - b.z);
  const orderedBranches = [...branchTracks].sort((a, b) => a.centroidX - b.centroidX);
  const firstSplit = firstSplitSection(orderedSections);
  const firstBranchZ = orderedBranches.length ? Math.min(...orderedBranches.map((track) => track.zMin)) : null;
  const rootSections = orderedSections.filter((section) => !firstSplit || section.z <= firstSplit.z);
  const nodeSections = orderedSections.filter((section) => {
    if (!firstSplit || firstBranchZ === null) return false;
    return section.z >= firstSplit.z && section.z <= firstBranchZ;
  });

  const root = {
    id: "root",
    type: "root",
    label: "Forearm/root",
    zRange: zRange(rootSections),
    inletBoundary: boundaryFromSection(rootSections[0], "root-inlet"),
    outletBoundary: boundaryFromSection(rootSections[rootSections.length - 1], "root-outlet"),
    sections: rootSections,
    sectionCount: rootSections.length,
  };

  const node = {
    id: "palm-knuckle-node",
    type: "junction",
    label: "Palm/knuckle node",
    zRange: zRange(nodeSections),
    inletBoundary: root.outletBoundary,
    outletBoundaries: [],
    sections: nodeSections,
    sectionCount: nodeSections.length,
  };

  const branches = orderedBranches.map((track, index) => {
    const inlet = boundaryFromSection(track.sections[0], `${track.id}-inlet`);
    const outlet = boundaryFromSection(track.sections[track.sections.length - 1], `${track.id}-outlet`);
    node.outletBoundaries.push(inlet);
    return {
      id: track.id,
      type: "branch",
      label: track.label ?? `Branch ${index + 1}`,
      track,
      sections: track.sections,
      zRange: [track.zMin, track.zMax],
      centerline: track.sections.map((section) => new THREE.Vector3(section.center.x, section.center.y, section.z)),
      inletBoundary: inlet,
      outletBoundary: outlet,
      averagePerimeter: track.normalizedPerimeter ?? track.avgPerimeter ?? inlet?.perimeter ?? 1,
      sectionCount: track.sections.length,
    };
  });

  const graph = {
    root,
    node,
    branches,
    edges: [
      { id: "root-to-node", from: root.id, to: node.id, role: "parent" },
      ...branches.map((branch) => ({ id: `${node.id}-to-${branch.id}`, from: node.id, to: branch.id, role: "child" })),
    ],
    stats: {
      sectionCount: orderedSections.length,
      rootSectionCount: rootSections.length,
      nodeSectionCount: nodeSections.length,
      branchCount: branches.length,
      firstSplitZ: firstSplit?.z ?? null,
      firstBranchZ,
    },
  };

  return graph;
}

function firstSplitSection(sections) {
  return sections.find((section) => (section.contours?.length ?? section.islandCount ?? 1) > 1) ?? null;
}

function zRange(sections) {
  if (!sections.length) return null;
  return [sections[0].z, sections[sections.length - 1].z];
}

function boundaryFromSection(section, id) {
  if (!section) return null;
  return {
    id,
    z: section.z,
    center: new THREE.Vector3(section.center.x, section.center.y, section.z),
    perimeter: section.perimeter,
    avgRadius: section.avgRadius,
    contour: section.contour.map((point) => new THREE.Vector3(point.x, point.y, section.z)),
    slotCount: Math.max(4, section.contour.length),
  };
}
