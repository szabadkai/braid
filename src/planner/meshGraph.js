import * as THREE from "three";

const DEFAULT_VERTEX_PRECISION = 1e-4;

export function buildMeshGraph(geometry, options = {}) {
  const precision = options.vertexPrecision ?? DEFAULT_VERTEX_PRECISION;
  const position = geometry?.attributes?.position;
  if (!position) {
    return emptyMeshGraph("missing position attribute");
  }

  const vertices = [];
  const vertexKeyToIndex = new Map();
  const faces = [];
  const vertexFaces = [];
  const vertexNeighbors = [];
  const edgeMap = new Map();
  const box = new THREE.Box3();

  for (let i = 0; i < position.count; i += 3) {
    const ids = [
      vertexIndexForPosition(position, i, precision, vertices, vertexKeyToIndex, vertexFaces, vertexNeighbors, box),
      vertexIndexForPosition(position, i + 1, precision, vertices, vertexKeyToIndex, vertexFaces, vertexNeighbors, box),
      vertexIndexForPosition(position, i + 2, precision, vertices, vertexKeyToIndex, vertexFaces, vertexNeighbors, box),
    ];

    if (new Set(ids).size < 3) continue;

    const a = vertices[ids[0]];
    const b = vertices[ids[1]];
    const c = vertices[ids[2]];
    const normal = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    const area = normal.length() * 0.5;
    if (area <= 1e-10) continue;
    normal.normalize();

    const faceIndex = faces.length;
    faces.push({
      id: faceIndex,
      vertices: ids,
      normal,
      area,
      center: new THREE.Vector3().addVectors(a, b).add(c).multiplyScalar(1 / 3),
      neighbors: [],
    });

    for (const id of ids) vertexFaces[id].push(faceIndex);
    addEdge(edgeMap, ids[0], ids[1], faceIndex);
    addEdge(edgeMap, ids[1], ids[2], faceIndex);
    addEdge(edgeMap, ids[2], ids[0], faceIndex);
    addNeighbor(vertexNeighbors, ids[0], ids[1]);
    addNeighbor(vertexNeighbors, ids[1], ids[2]);
    addNeighbor(vertexNeighbors, ids[2], ids[0]);
  }

  const edges = [];
  let boundaryEdgeCount = 0;
  let nonManifoldEdgeCount = 0;
  for (const [key, edge] of edgeMap.entries()) {
    const [a, b] = edge.vertices;
    const length = vertices[a].distanceTo(vertices[b]);
    const edgeRecord = { key, vertices: edge.vertices, faces: edge.faces, length };
    edges.push(edgeRecord);

    if (edge.faces.length === 1) boundaryEdgeCount += 1;
    if (edge.faces.length > 2) nonManifoldEdgeCount += 1;
    if (edge.faces.length >= 2) {
      for (const faceA of edge.faces) {
        for (const faceB of edge.faces) {
          if (faceA !== faceB && !faces[faceA].neighbors.includes(faceB)) faces[faceA].neighbors.push(faceB);
        }
      }
    }
  }

  const graph = {
    vertices,
    faces,
    edges,
    vertexFaces,
    vertexNeighbors,
    edgeMap,
    box,
    vertexSpatialIndex: buildVertexSpatialIndex(vertices, box, options.spatialCellSize),
    faceSpatialIndex: null,
    stats: {
      sourceVertexCount: position.count,
      vertexCount: vertices.length,
      faceCount: faces.length,
      edgeCount: edges.length,
      boundaryEdgeCount,
      nonManifoldEdgeCount,
      averageVertexDegree: averageDegree(vertexNeighbors),
      averageFaceAdjacency: faces.length
        ? faces.reduce((sum, face) => sum + face.neighbors.length, 0) / faces.length
        : 0,
    },
  };
  graph.faceSpatialIndex = buildFaceSpatialIndex(faces, graph.vertexSpatialIndex.cellSize);
  graph.stats.spatialCellSize = graph.vertexSpatialIndex.cellSize;
  graph.stats.spatialCellCount = graph.vertexSpatialIndex.cells.size;
  graph.stats.faceSpatialCellCount = graph.faceSpatialIndex.cells.size;

  return {
    ...graph,
    nearestSurfacePoint: (point, filter = null) => nearestSurfacePoint(graph, point, filter),
    nearestVertex: (point, filter = null) => nearestVertex(graph, point, filter),
    edgeLength: (a, b) => graph.edgeMap.get(edgeKey(a, b))?.length ?? vertices[a]?.distanceTo(vertices[b]) ?? Infinity,
  };
}

function emptyMeshGraph(reason) {
  return {
    vertices: [],
    faces: [],
    edges: [],
    vertexFaces: [],
    vertexNeighbors: [],
    edgeMap: new Map(),
    box: new THREE.Box3(),
    stats: {
      reason,
      sourceVertexCount: 0,
      vertexCount: 0,
      faceCount: 0,
      edgeCount: 0,
      boundaryEdgeCount: 0,
      nonManifoldEdgeCount: 0,
      averageVertexDegree: 0,
      averageFaceAdjacency: 0,
    },
    nearestSurfacePoint: () => null,
    nearestVertex: () => null,
    edgeLength: () => Infinity,
  };
}

function vertexIndexForPosition(position, index, precision, vertices, vertexKeyToIndex, vertexFaces, vertexNeighbors, box) {
  const point = new THREE.Vector3().fromBufferAttribute(position, index);
  const key = vertexKey(point, precision);
  const existing = vertexKeyToIndex.get(key);
  if (existing !== undefined) return existing;

  const id = vertices.length;
  vertexKeyToIndex.set(key, id);
  vertices.push(point);
  vertexFaces.push([]);
  vertexNeighbors.push([]);
  box.expandByPoint(point);
  return id;
}

function vertexKey(point, precision) {
  return [point.x, point.y, point.z].map((value) => Math.round(value / precision)).join(",");
}

function edgeKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function addEdge(edgeMap, a, b, faceIndex) {
  const key = edgeKey(a, b);
  const existing = edgeMap.get(key);
  if (existing) {
    existing.faces.push(faceIndex);
    return;
  }
  edgeMap.set(key, { vertices: a < b ? [a, b] : [b, a], faces: [faceIndex] });
}

function addNeighbor(vertexNeighbors, a, b) {
  if (!vertexNeighbors[a].includes(b)) vertexNeighbors[a].push(b);
  if (!vertexNeighbors[b].includes(a)) vertexNeighbors[b].push(a);
}

function averageDegree(vertexNeighbors) {
  return vertexNeighbors.length
    ? vertexNeighbors.reduce((sum, neighbors) => sum + neighbors.length, 0) / vertexNeighbors.length
    : 0;
}

function nearestVertex(graph, point, filter = null) {
  if (graph.vertexSpatialIndex) {
    const indexed = nearestIndexedVertex(graph, point, filter);
    if (indexed) return indexed;
  }
  let best = null;
  for (let i = 0; i < graph.vertices.length; i += 1) {
    if (filter && !filter(i, graph)) continue;
    const distanceSq = graph.vertices[i].distanceToSquared(point);
    if (!best || distanceSq < best.distanceSq) best = { vertexIndex: i, point: graph.vertices[i], distanceSq };
  }
  return best ? { ...best, distance: Math.sqrt(best.distanceSq) } : null;
}

function buildVertexSpatialIndex(vertices, box, requestedCellSize) {
  const size = new THREE.Vector3();
  box.getSize(size);
  const diagonal = Math.max(size.length(), 1);
  const cellSize = requestedCellSize ?? Math.max(diagonal / 80, 2);
  const cells = new Map();

  for (let i = 0; i < vertices.length; i += 1) {
    const key = spatialKey(vertices[i], cellSize);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(i);
  }

  return { cellSize, cells };
}

function nearestIndexedVertex(graph, point, filter = null) {
  const index = graph.vertexSpatialIndex;
  const [cx, cy, cz] = spatialCoords(point, index.cellSize);
  let best = null;
  const maxRadius = 12;

  for (let radius = 0; radius <= maxRadius; radius += 1) {
    let visitedAny = false;
    for (let ix = cx - radius; ix <= cx + radius; ix += 1) {
      for (let iy = cy - radius; iy <= cy + radius; iy += 1) {
        for (let iz = cz - radius; iz <= cz + radius; iz += 1) {
          if (Math.max(Math.abs(ix - cx), Math.abs(iy - cy), Math.abs(iz - cz)) !== radius) continue;
          const vertices = index.cells.get(`${ix}|${iy}|${iz}`);
          if (!vertices) continue;
          visitedAny = true;
          for (const vertexIndex of vertices) {
            if (filter && !filter(vertexIndex, graph)) continue;
            const distanceSq = graph.vertices[vertexIndex].distanceToSquared(point);
            if (!best || distanceSq < best.distanceSq) {
              best = { vertexIndex, point: graph.vertices[vertexIndex], distanceSq };
            }
          }
        }
      }
    }

    const radiusDistance = radius * index.cellSize;
    if (best && (!visitedAny || Math.sqrt(best.distanceSq) <= radiusDistance)) {
      return { ...best, distance: Math.sqrt(best.distanceSq) };
    }
  }

  return best ? { ...best, distance: Math.sqrt(best.distanceSq) } : null;
}

function spatialKey(point, cellSize) {
  return spatialCoords(point, cellSize).join("|");
}

function spatialCoords(point, cellSize) {
  return [Math.floor(point.x / cellSize), Math.floor(point.y / cellSize), Math.floor(point.z / cellSize)];
}

function nearestSurfacePoint(graph, point, filter = null) {
  if (graph.faceSpatialIndex) {
    const indexed = nearestIndexedSurfacePoint(graph, point, filter);
    if (indexed) return indexed;
  }
  const triangle = new THREE.Triangle();
  const closest = new THREE.Vector3();
  let best = null;

  for (const face of graph.faces) {
    if (filter && !filter(face, graph)) continue;
    const [ia, ib, ic] = face.vertices;
    triangle.set(graph.vertices[ia], graph.vertices[ib], graph.vertices[ic]);
    triangle.closestPointToPoint(point, closest);
    const distanceSq = closest.distanceToSquared(point);
    if (!best || distanceSq < best.distanceSq) {
      best = {
        faceIndex: face.id,
        point: closest.clone(),
        normal: face.normal,
        distanceSq,
      };
    }
  }

  return best ? { ...best, distance: Math.sqrt(best.distanceSq) } : null;
}

function buildFaceSpatialIndex(faces, cellSize) {
  const cells = new Map();
  for (const face of faces) {
    const key = spatialKey(face.center, cellSize);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(face.id);
  }
  return { cellSize, cells };
}

function nearestIndexedSurfacePoint(graph, point, filter = null) {
  const index = graph.faceSpatialIndex;
  const [cx, cy, cz] = spatialCoords(point, index.cellSize);
  const triangle = new THREE.Triangle();
  const closest = new THREE.Vector3();
  let best = null;
  const maxRadius = 12;

  for (let radius = 0; radius <= maxRadius; radius += 1) {
    let visitedAny = false;
    for (let ix = cx - radius; ix <= cx + radius; ix += 1) {
      for (let iy = cy - radius; iy <= cy + radius; iy += 1) {
        for (let iz = cz - radius; iz <= cz + radius; iz += 1) {
          if (Math.max(Math.abs(ix - cx), Math.abs(iy - cy), Math.abs(iz - cz)) !== radius) continue;
          const faceIndexes = index.cells.get(`${ix}|${iy}|${iz}`);
          if (!faceIndexes) continue;
          visitedAny = true;
          for (const faceIndex of faceIndexes) {
            const face = graph.faces[faceIndex];
            if (filter && !filter(face, graph)) continue;
            const [ia, ib, ic] = face.vertices;
            triangle.set(graph.vertices[ia], graph.vertices[ib], graph.vertices[ic]);
            triangle.closestPointToPoint(point, closest);
            const distanceSq = closest.distanceToSquared(point);
            if (!best || distanceSq < best.distanceSq) {
              best = {
                faceIndex: face.id,
                point: closest.clone(),
                normal: face.normal,
                distanceSq,
              };
            }
          }
        }
      }
    }

    const radiusDistance = radius * index.cellSize;
    if (best && (!visitedAny || Math.sqrt(best.distanceSq) <= radiusDistance)) {
      return { ...best, distance: Math.sqrt(best.distanceSq) };
    }
  }

  return best ? { ...best, distance: Math.sqrt(best.distanceSq) } : null;
}
