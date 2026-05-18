export function routeMeshEdgeAStar(meshGraph, startPoint, endPoint, options = {}) {
  const start = meshGraph?.nearestVertex?.(startPoint, options.vertexFilter);
  const end = meshGraph?.nearestVertex?.(endPoint, options.vertexFilter);
  if (!start || !end) return { points: [], vertexPath: [], length: 0, status: "missing-endpoint" };

  const vertexPath = shortestVertexPath(meshGraph, start.vertexIndex, end.vertexIndex, options);
  if (vertexPath.length === 0) return { points: [], vertexPath, length: 0, status: "no-route" };

  const points = vertexPath.map((index) => meshGraph.vertices[index].clone());
  return {
    points,
    vertexPath,
    length: pathLength(meshGraph, vertexPath),
    status: "ok",
  };
}

function shortestVertexPath(meshGraph, startIndex, endIndex, options) {
  const open = new MinHeap();
  open.push(startIndex, heuristic(meshGraph, startIndex, endIndex));
  const closed = new Set();
  const cameFrom = new Map();
  const gScore = new Map([[startIndex, 0]]);
  const maxVisited = options.maxVisited ?? 20000;
  let visited = 0;

  while (open.size > 0 && visited < maxVisited) {
    visited += 1;
    const current = open.pop();
    if (closed.has(current)) continue;
    if (current === endIndex) return reconstructPath(cameFrom, current);
    closed.add(current);

    for (const neighbor of meshGraph.vertexNeighbors[current] ?? []) {
      if (closed.has(neighbor)) continue;
      if (options.vertexFilter && !options.vertexFilter(neighbor, meshGraph)) continue;
      const tentative = (gScore.get(current) ?? Infinity) + meshGraph.edgeLength(current, neighbor);
      if (tentative >= (gScore.get(neighbor) ?? Infinity)) continue;
      cameFrom.set(neighbor, current);
      gScore.set(neighbor, tentative);
      open.push(neighbor, tentative + heuristic(meshGraph, neighbor, endIndex));
    }
  }

  return [];
}

function heuristic(meshGraph, a, b) {
  return meshGraph.vertices[a].distanceTo(meshGraph.vertices[b]);
}

function reconstructPath(cameFrom, current) {
  const path = [current];
  while (cameFrom.has(current)) {
    current = cameFrom.get(current);
    path.unshift(current);
  }
  return path;
}

function pathLength(meshGraph, vertexPath) {
  let length = 0;
  for (let i = 1; i < vertexPath.length; i += 1) {
    length += meshGraph.edgeLength(vertexPath[i - 1], vertexPath[i]);
  }
  return length;
}

class MinHeap {
  constructor() {
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  push(value, priority) {
    this.items.push({ value, priority });
    this.bubbleUp(this.items.length - 1);
  }

  pop() {
    const top = this.items[0];
    const tail = this.items.pop();
    if (this.items.length > 0 && tail) {
      this.items[0] = tail;
      this.sinkDown(0);
    }
    return top?.value;
  }

  bubbleUp(index) {
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.items[parent].priority <= this.items[index].priority) break;
      [this.items[parent], this.items[index]] = [this.items[index], this.items[parent]];
      index = parent;
    }
  }

  sinkDown(index) {
    while (true) {
      const left = index * 2 + 1;
      const right = left + 1;
      let smallest = index;
      if (left < this.items.length && this.items[left].priority < this.items[smallest].priority) smallest = left;
      if (right < this.items.length && this.items[right].priority < this.items[smallest].priority) smallest = right;
      if (smallest === index) break;
      [this.items[smallest], this.items[index]] = [this.items[index], this.items[smallest]];
      index = smallest;
    }
  }
}
