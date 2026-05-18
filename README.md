# Braid Slicer POC

A static browser proof of concept for a digitally configurable braided-reinforcement platform: continuous structures that branch without losing control.

The working machine assumption is intentionally forward-looking, but the machine head is still planar: carriers are not limited to a fixed maypole ring, yet every spool stays on one shared 2D carrier plane. The part feed moves the active braid contour to that plane. In branch mode, each carrier is treated as an independently commanded agent on the shared plane, with branch-local X/Y paths around the active contour. That makes continuous arm-to-palm-to-finger braid planning the primary target rather than a special case of current ring-braider hardware.

## Product Strategy

Branching is treated as a first-class topology, not an edge-case visualization. The product language follows a three-layer model:

- **Platform:** digital-to-physical braided reinforcement with traceable carrier programs.
- **Geometry family:** Tube, Branch, Fork, Node, or Lattice, depending on topology.
- **Application line:** medical, construction, wearables, aerospace, or energy language can sit on top without changing the core planner.

The app now exposes four proof pillars in the interface and exported branch program metadata:

- **Continuous through branches:** conserved yarn IDs and root-to-outlet routing.
- **Controlled complexity:** braid angle, carrier count, yarn width, and free-carrier assumptions remain explicit.
- **Measured branch-zone quality:** branch coverage, single-strand-only area, minimum spacing, and unsupported spans are reported.
- **Digital traceability:** STL geometry, branch graph, planner stats, and generated program data stay connected.

The current prototype:

- Loads an STL in the browser.
- Includes the realistic `Hand and Forearm - Full.stl` sample from the project folder.
- Slices the mesh along the Z axis.
- Generates clockwise and counterclockwise braid curves.
- Animates carriers pulling free thread spans onto the part.
- Detects separate cross-section islands so branched parts do not silently get treated as one clean tube.
- Supports a `Continuous arm to branches` preview mode for finger-like geometry.
- Allocates independent free-carrier groups per branch, keeps their yarn paths continuous from the root contour, and exports a free-carrier JSON program with a fixed carrier plane and model feed offsets.
- Labels the branch planner around continuity, controlled variation, branch-zone quality, and geometry-to-program traceability.
- Checks current spool-center spacing on the carrier plane and warns about likely spool collisions.
- Defaults to 120 carriers and allows up to 240 carriers for hand-scale branch exploration.
- Estimates coverage, braid-front position, and carrier RPM.
- Exports simple synchronized `Z`/`A` G-code.

For the hand model, click `Hand model`. The app switches to `Continuous arm to branches`, filters the arm/palm trunk out of the branch set, and previews five finger passes.

## Run Locally

Install dependencies and run the Vite dev server:

```sh
npm install
npm run dev
```

Then open:

```text
http://localhost:5173/braid/
```

## Deploy To GitHub Pages

Push to `main` and enable GitHub Pages with `GitHub Actions` as the source. The included workflow runs `npm ci`, builds the Vite app, uploads `dist`, and deploys it to Pages.

## POC Limits

- Assumes the braid axis is Z.
- The default single-contour preview is still a ring-mode baseline and works best for tube-like parts.
- Branched STLs are previewed under the ideal single-plane free-carrier assumption with continuous root-to-branch yarn paths, but true junction braiding still needs full collision, crossing-order, and tension planning.
- Uses section contours approximated from triangle-plane intersections.
- Does not yet model yarn tension, slip, horn gear carrier choreography, or real machine feedback.
- G-code is conceptual: `Z` is part feed/takeup and `A` is carrier ring rotation.
