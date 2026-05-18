# Branched Braid Research Plan

## Problem

The current preview still creates loose transfer yarns because it treats branch generation as a sequence of sliced contours with phase interpolation. That is not enough for a hand: the palm and knuckles are a multi-branch textile junction, not a set of independent tubes.

The next algorithm should model:

- yarn topology first
- surface contact second
- carrier movement third

Circular carrier motion should be an optional machine backend, not the source of the braid geometry.

## Research Findings

### Branched braids need a dedicated node model

The 3D hexagonal braiding literature abstracts a bifurcation stent as round braids plus a nodal region. It explicitly preserves continuous filaments and constant total filament count through the split. In the cited example, 24 main-branch filaments become 12 filaments in each side branch, and the node is closed by filaments switching branch/direction at the node.

Source:
Innovation in 3D Braiding Technology and Its Applications
https://publications.rwth-aachen.de/record/822084/files/822084.pdf

### Holes and reduced density at transitions are the known failure mode

The bifurcation-stent literature calls out reduced density and holes at transition areas as the defect to solve. The proposed manufacturing target is simultaneous secondary-branch production with a seamless transition area and homogeneous density.

Source:
BayPAT: Innovative braiding technique and bifurcation stents with a seamless transition area
https://www.baypat.de/uploads/techOffers/Katrin-Bercht_Tech-Offer_B78126.pdf

### Arbitrary mandrel braiding is governed by yarn contact/fell points, not slice phase

For complex mandrels, braid prediction models use the yarn's fell point and a minimum path condition: the yarn contact point is chosen where the path from previous braid point to carrier is minimized while staying tangent/contacting the mandrel surface. This is much closer to the real problem than interpolating between contour phases.

Source:
Prediction of the braid pattern on arbitrary-shaped mandrels using the minimum path condition
https://www.sciencedirect.com/science/article/pii/S026635381300448X

### Complex preform prediction is a validated numerical problem

Kessels and Akkerman model yarn trajectories on complex, non-axisymmetric braided preforms and validate against experiments. The key implication for this app is that fiber angle and path prediction must happen on the actual mandrel shape, not on isolated 2D contours.

Source:
Prediction of the yarn trajectories on complex braided preforms
https://research.utwente.nl/en/publications/prediction-of-the-yarn-trajectories-on-complex-braided-preforms

### Surface geodesics / streamlines are the right computational base

The heat method computes geodesic distance on triangle meshes efficiently enough to reuse after precomputation. Evenly spaced streamline algorithms on triangulated surfaces solve a related density-control problem for vector fields on surfaces.

Sources:
Geodesics in Heat
https://www.cs.cmu.edu/~kmcrane/Projects/HeatMethod/paperTOG.pdf

Improved algorithm for generating evenly-spaced streamlines from an orientation field on a triangulated surface
https://www.sciencedirect.com/science/article/pii/S0169260724001986

## Replacement Architecture

### 1. Mesh Graph

Build an adjacency graph over the STL triangles:

- vertices, edges, faces
- face normals and areas
- vertex-to-face and face-to-face adjacency
- spatial index for nearest surface projection

This becomes the routing substrate. Slices are still useful for detecting branch fronts, but not for final yarn paths.

### 2. Branch Skeleton

Detect a branch graph:

```text
forearm -> palm node -> finger branches
```

Each branch node stores:

- parent inlet boundary
- child outlet boundaries
- transition surface patch
- target filament counts
- permitted node-crossing operations

### 3. Filament Topology Solver

Create a conserved set of yarn IDs.

Rules:

- no yarn appears from nowhere
- no yarn disappears unless explicitly terminated
- each child gets a contiguous, balanced subset of parent yarns
- clockwise/counterclockwise families remain balanced
- node-closure yarns are explicit topological events, not visual filler

Output:

```js
{
  yarnId,
  family,
  parentBoundarySlot,
  childBranchId,
  childBoundarySlot,
  nodeCrossingRole
}
```

### 4. Surface Contact Solver

For each yarn and each time/front step, solve a surface contact point using:

```text
minimize:
  path length from previous contact
  + distance to target braid angle field
  + spacing error against neighboring yarns
  + transfer/crossing penalty

subject to:
  point lies on mesh patch
  yarn remains in its assigned topological lane
  no long free-space jump
```

First practical version:

- use Dijkstra/A* over mesh edges for surface paths
- add Steiner samples along triangle edges later
- use heat-method distance fields once the mesh graph version works

### 5. Density Solver

Evaluate local density on the actual surface:

- nearest-neighbor yarn spacing
- crossing cell size
- local braid angle
- uncovered holes
- overpacked zones

The renderer should color bad regions instead of pretending the braid is correct.

### 6. Carrier Backend

Only after yarn paths are valid:

- map each yarn front contact to a free-carrier target
- solve carrier trajectories on the shared 2D machine plane
- handle collision and tension warnings

Carrier motion should not define the textile.

## Implementation Milestones

1. Build mesh adjacency and nearest-surface projection.
2. Replace contour-only yarns with mesh-edge surface paths for the palm/knuckle transition.
3. Add conserved yarn ID topology and show parent-to-child assignment graph.
4. Add surface spacing validation and mark holes/loose transfers.
5. Implement geodesic routing with A* first.
6. Upgrade to heat-method/vector-field routing for smoother paths.
7. Reintroduce node-closure yarns only when they are surface-constrained.

## Current Code Decision

Do not keep tuning `buildBranchYarns()` with more phase interpolation. It can remain as a fallback preview, but the real planner should be a new module, likely:

```text
src/planner/meshGraph.js
src/planner/branchGraph.js
src/planner/yarnTopology.js
src/planner/surfaceRouting.js
src/planner/densityAnalysis.js
```

## Brand/Product Translation

The research framing should show up directly in the product, because branchability is the differentiating capability:

- Position the platform as digitally configurable braided reinforcement for continuous structures that branch without losing control.
- Treat topology as a product family layer: Tube, Branch, Fork, Node, and Lattice should be legible names rather than hidden implementation modes.
- Keep branch quality measurable in the UI and exports: local coverage, single-strand-only regions, unsupported spans, minimum spacing, braid angle, carrier count, and yarn width.
- Avoid promising unlimited topology freedom. The credible claim is managed branching with explicit planner, sensing, and machine constraints.
- Use node-and-centerline language in the interface: junction continuity, branch-local routing, conserved yarn IDs, and branch-zone proof points.

## Current Implementation Plan

### Completed first milestone

- `src/planner/meshGraph.js` builds a deduplicated triangle mesh graph from STL geometry, including vertices, faces, edge lengths, vertex adjacency, face adjacency, face normals, face areas, boundary/non-manifold counts, and brute-force nearest surface/vertex lookup.
- `src/planner/branchGraph.js` converts existing slice-derived `state.branchTracks` into the first explicit graph: `root -> palm-knuckle-node -> finger outlets`.
- `src/planner/yarnTopology.js` creates conserved global yarn IDs and assigns contiguous parent yarn groups to branch outlets.
- `src/planner/surfaceRouting.js` includes a mesh-edge A* route primitive for the next milestone.
- `src/planner/densityAnalysis.js` reports early mesh/topology warnings.
- `src/planner/branchPlanner.js` orchestrates the new planner and returns diagnostics without replacing the legacy branch preview.

### Current integration state

- Branch mode defaults to the planner-routed preview. The legacy `buildBranchYarns()` renderer remains available from the Branch renderer select for comparison.
- Branch mode now builds `mesh planner V1` diagnostics in parallel and shows mesh face/edge/vertex counts plus conserved yarn assignment in the branch summary.
- Branch mode now renders continuous root-to-finger planner polylines for all conserved yarns. Each path stitches root surface contacts, a mesh-edge A* node transfer, and child-branch surface contacts.
- Node routes first use an explicit branch corridor patch filter, then warn if a route requires a loose z-band fallback.
- Density diagnostics report long unsupported spans and sampled minimum route spacing.
- Mesh graph now includes vertex and face spatial indexes for faster nearest lookup.
- Root and finger path samples are projected to nearest mesh triangle points and resampled to reduce long unsupported spans.
- Root and finger path phases now progress by braid angle while preserving node inlet/outlet topology.
- Node A* routing now uses per-yarn lane waypoints to reduce shortest-path collapse through the junction.
- Planner carrier visualization uses a separated global free-carrier layout, while pull spans still point at planner contacts.
- Warnings now distinguish the legacy contour-interpolated preview from the new mesh/topology planner.

### Next implementation milestone

1. Replace the remaining projected root/finger sample interpolation with true mesh-edge or heat-method streamlines.
2. Add route optimization/lane repulsion in the palm node; current shortest-path routing still leaves same-family overlap in tight corridors.
3. Upgrade density diagnostics from sampled pair spacing to patch area coverage and uncovered-cell detection.
4. Replace the separated carrier visualization with a real collision-aware free-carrier trajectory solver.
5. Add route smoothing over the mesh once topology and density checks are stable.
