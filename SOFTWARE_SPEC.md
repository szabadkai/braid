# CNC Braiding Slicer Specification

## Product Goal

Create software that accepts an STL model and generates machine instructions for a CNC braiding machine to envelope the part in braid. The software must also animate the braiding process so the user can inspect thread motion, carrier motion, braid coverage, braid angle, and likely manufacturing problems before running the machine.

## Primary User Workflow

```text
import STL
  -> orient and scale part
  -> define braiding machine
  -> define yarn and braid architecture
  -> generate braid path
  -> simulate carrier/thread motion
  -> inspect coverage and collisions
  -> export G-code / machine program
```

## Initial Machine Scope

The software should support two machine models.

### Baseline Ring Mode

The first POC uses a robot/takeup-style overbraiding setup:

- A carrier ring or braider head surrounds the workpiece.
- The part/mandrel advances through the braider along a chosen braid axis.
- Carriers rotate around the part in clockwise and counterclockwise groups.
- The deposited yarn forms helical paths on the part surface.

This is simpler than solving arbitrary horn gear/switch choreography first, but it still produces useful braid simulation and G-code.

### Ideal Free 2D Carrier Mode

The intended target is a machine where carriers can be moved almost arbitrarily on one shared 2D carrier plane. The slicer should optimize for this new hardware class first, not for the constraints of current ring braiders.

In this mode, each carrier has its own controllable trajectory:

```ts
type FreeCarrierMachine = {
  type: "free-carrier";
  carrierPlaneZ: number;
  carriers: FreeCarrier[];
  workspace: WorkspaceLimits;
  maxCarrierSpeed: number;
  maxCarrierAcceleration: number;
  minCarrierSeparation: number;
  yarnFeedEyeOffset: number;
};
```

This is the machine model needed for branched parts such as hands, forks, anatomical shapes, lattice joints, and multi-limb structures. Hand-scale continuous braids should assume 100+ carriers as normal, with the early UI targeting roughly 120 carriers by default and allowing higher-count studies. The slicer must be able to split the braid front into multiple active contours, assign carriers to those contours, preserve continuous yarn paths from the root contour into each branch, and later merge or terminate branch programs.

Later versions can add:

- Maypole horn gear simulation
- Switch planning
- 3D rotary braiders
- Full collision-aware carrier scheduling

## Required Inputs

### Geometry

- STL mesh file
- Units: millimeters by default
- User-selectable braid axis
- Optional user-defined part centerline
- Optional keep-out zones
- Optional start/end trim planes

### Machine Definition

```ts
type MachineConfig = {
  type: "overbraider" | "free-carrier";
  carrierCount: number;
  carrierRingRadius: number;
  carrierRingZOffset: number;
  maxTakeupSpeed: number;
  maxCarrierRpm: number;
  gcodeDialect: "generic" | "grbl" | "linuxcnc" | "custom";
};
```

### Braid Definition

```ts
type BraidSpec = {
  pattern: "biaxial-1-over-1" | "biaxial-2-over-2" | "triaxial";
  targetBraidAngleDeg: number | CurveByLength;
  yarnWidthMm: number;
  yarnThicknessMm: number;
  yarnCount: number;
  coverageTarget: number;
};
```

### Process Settings

```ts
type ProcessSettings = {
  layerCount: number;
  startLeadInMm: number;
  endLeadOutMm: number;
  sampleSpacingMm: number;
  safetyClearanceMm: number;
  nominalTensionN?: number;
};
```

## Geometry Processing

The STL must be converted into a braidable path representation.

For the first implementation:

1. Align the part to a braid axis, initially `Z`.
2. Slice the STL with planes perpendicular to the braid axis.
3. Extract cross-section contours.
4. Estimate local perimeter and equivalent radius at each slice.
5. Generate contact points around each section.
6. Build deposited yarn paths as helices over the evolving cross-sections.

For free-carrier machines, the section model must preserve separate contours instead of collapsing each slice into one radial outline. A hand-like STL can have one palm contour that splits into five finger contours. The slicer must treat that as a branch event:

```text
single root contour
  -> split into several contours
  -> allocate carrier groups to each branch
  -> keep each assigned yarn continuous from root to branch
  -> braid each branch with its own local contour frame
  -> optionally merge or terminate branches
```

For each axial station:

```ts
type Section = {
  z: number;
  contours: SectionContour[];
  outerPerimeterMm: number;
  equivalentRadiusMm: number;
  centroid: Vec2;
};

type SectionContour = {
  id: string;
  parentId?: string;
  points: Vec2[];
  perimeterMm: number;
  centroid: Vec2;
};
```

Important assumptions for MVP:

- The part is reasonably tube-like along the braid axis.
- Each slice has one dominant outer contour.
- Severe undercuts are warned about, not fully solved.
- Concave regions may be bridged by yarn rather than perfectly contacted.

## Braid Path Generation

The slicer should generate one deposited surface path per yarn.

For a circular approximation:

```text
tan(braidAngle) = circumferential_speed / axial_takeup_speed
```

Equivalently, for each axial step:

```text
dTheta = dz * tan(angle) / localRadius
```

For non-circular sections, use local perimeter:

```text
surfaceDistanceAroundSection = dz * tan(angle)
uNext = uCurrent + surfaceDistanceAroundSection / localPerimeter
```

Where `u` is normalized position around the section contour.

Each yarn path is:

```text
yarn_i(z) = surfacePoint(section(z), u_i(z))
```

Clockwise yarns increment `u`; counterclockwise yarns decrement `u`.

For branched geometry in free-carrier mode:

1. Track each cross-section contour independently.
2. Detect split and merge events between neighboring slices.
3. Allocate carriers to branches based on contour perimeter, target coverage, and yarn count.
4. Generate root-to-branch yarn paths so the arm, palm, and fingers are one continuous textile.
5. Generate separate local braid coordinates for each branch after the split.
6. Plan carrier transfer trajectories through free space between branch assignments.
7. Check carrier-carrier, carrier-part, and free-yarn collisions.

The output is no longer one global helix. It is a braid-front graph:

```text
root arm/palm path
  -> branch A carrier group
  -> branch B carrier group
  -> branch C carrier group
```

## Thread Pull Simulation

The animation must show both deposited and active thread geometry.

At time `t`:

- The braid front is at axial position `z(t)`.
- Each carrier has a ring position around the braid head.
- Each yarn has a free span from carrier feed point to current contact point.
- Previously deposited yarn remains on the STL/mandrel surface.

Frame data:

```ts
type SimulationFrame = {
  timeSec: number;
  braidFrontZ: number;
  carriers: CarrierPose[];
  freeYarnSpans: YarnPolyline[];
  depositedYarns: YarnPolyline[];
  warnings: SimulationWarning[];
};
```

Visualization requirements:

- STL mesh visible and optionally transparent.
- Carrier ring visible.
- Carriers animated around the ring.
- Free thread spans shown from carriers to braid point.
- Deposited braid paths drawn on the part.
- Playback, pause, scrubber, and speed control.
- Color separation for clockwise/counterclockwise/axial yarns.
- Warnings visible on the timeline.

## Manufacturing Checks

The slicer should report:

- Braid angle outside machine limits
- Takeup speed outside limits
- Carrier RPM outside limits
- Coverage below target
- Excessive local curvature
- Undercuts relative to braid axis
- Carrier ring collision with part
- Free yarn span collision with part, approximate at first
- Start/end regions with incomplete coverage

## G-code Output

The first exporter should use generic coordinated axes:

```text
Z = takeup / part feed axis
A = carrier ring rotation angle
B = optional mandrel rotation
F = feed rate
```

Example conceptual output:

```gcode
G21 ; millimeters
G90 ; absolute positioning
G1 Z0 A0 F500
G1 Z10 A45 F500
G1 Z20 A90 F500
```

The actual machine may not use conventional G-code for individual carriers. Therefore the exporter must be modular:

```ts
type MachineProgram = {
  axes: AxisCommand[];
  carrierSchedule?: CarrierCommand[];
  switchSchedule?: SwitchCommand[];
  metadata: ProgramMetadata;
};
```

For free-carrier hardware, the preferred intermediate output should be a time-indexed machine program rather than plain rotary-axis G-code:

```json
{
  "timeSec": 1.25,
  "takeup": { "z": 42.0, "feedRate": 180, "modelOffsetToCarrierPlaneZ": -66.0 },
  "spoolClearance": { "minimumSeparationMm": 9, "nearestPair": ["C01", "C02"], "minimumDistanceMm": 14.2, "collisionRisk": false },
  "carriers": [
    { "id": "C01", "x": 33.2, "y": 11.4, "z": -24.0, "feedRate": 120 },
    { "id": "C02", "x": -31.8, "y": 13.1, "z": -24.0, "feedRate": 120 }
  ]
}
```

A postprocessor can then convert this intermediate program to the actual controller format.

Postprocessors:

- Generic G-code
- GRBL-style rotary axis
- LinuxCNC
- Custom JSON
- Future PLC table output

## File Formats

### Project File

Use JSON for project state:

```json
{
  "geometry": {
    "sourceStl": "part.stl",
    "unit": "mm",
    "braidAxis": [0, 0, 1]
  },
  "machine": {},
  "braid": {},
  "process": {}
}
```

### Simulation Cache

Use a separate generated cache for heavy frame/path data:

```json
{
  "sections": [],
  "yarnPaths": [],
  "frames": []
}
```

## User Interface

Main views:

1. **Setup**
   - Import STL
   - Orient model
   - Set units and braid axis

2. **Machine**
   - Carrier count
   - Ring radius
   - RPM limits
   - Takeup axis limits

3. **Braid**
   - Pattern
   - Braid angle
   - Yarn width/thickness
   - Layer count

4. **Simulate**
   - 3D animation
   - Timeline
   - Coverage preview
   - Warnings

5. **Export**
   - G-code/postprocessor selection
   - Program preview
   - Save output

## MVP Definition

The first working prototype is successful when it can:

1. Load an STL.
2. Slice it into cross-sections along `Z`.
3. Generate clockwise and counterclockwise braid curves over the part.
4. Animate a carrier ring pulling threads onto the part.
5. Generate simple synchronized `Z` and `A` G-code.
6. Show warnings for obvious unbraidable geometry.

The second POC should add free-carrier preview mode:

1. Preserve multiple section contours.
2. Detect branch regions.
3. Show carrier groups assigned to each branch.
4. Generate continuous root-to-branch yarn paths for arm-to-finger braid planning.
5. Animate carriers moving independently around active contours.
6. Export a JSON machine-program preview before attempting final controller code.

## Non-Goals for MVP

- Perfect yarn physics
- Real tension solving
- Full maypole carrier collision planning
- Automatic fixture design
- Guaranteed manufacturability for all STL shapes

## Technical Architecture

Recommended stack for the first prototype:

- TypeScript
- Vite
- React
- Three.js / React Three Fiber for STL viewing and animation
- Zustand or equivalent small client-side state store
- A mesh slicing library or custom plane/triangle intersection module
- JSON project files
- Modular postprocessor system
- Static-site deployment to GitHub Pages

The application must run fully in the browser for the initial product. No backend service should be required for STL import, slicing, simulation, preview, or G-code export.

Browser-only requirements:

- Parse STL files client-side.
- Keep project state in browser memory.
- Allow saving/loading project JSON files.
- Generate G-code as a downloadable text file.
- Generate simulation data locally.
- Avoid server-side file storage.
- Avoid native dependencies that prevent static deployment.

GitHub Pages deployment requirements:

- Build output must be static HTML, JS, CSS, and assets.
- Use relative asset paths or configure Vite `base` for the repository path.
- Include an automated GitHub Actions deploy workflow.
- Support direct browser use from `https://<user>.github.io/<repo>/`.
- Do not require API keys or server environment variables.

Suggested modules:

```text
src/
  geometry/
    stlLoader.ts
    meshSlicer.ts
    sections.ts
    surfaceSampler.ts
  braid/
    braidSpec.ts
    pathGenerator.ts
    coverage.ts
  machine/
    machineConfig.ts
    kinematics.ts
    limits.ts
  simulation/
    frameBuilder.ts
    warnings.ts
  export/
    machineProgram.ts
    gcodePost.ts
  ui/
    app.tsx
    scene/
  persistence/
    projectFile.ts
```

Suggested repository structure:

```text
/
  index.html
  package.json
  vite.config.ts
  src/
  public/
    sample-models/
  .github/
    workflows/
      deploy-pages.yml
```

## Web Application Requirements

The software should be a single-page application.

Primary screens:

- Import
- Setup
- Machine
- Braid
- Simulate
- Export

The app should support drag-and-drop STL import. Imported STL files should remain local to the user's browser unless the user explicitly downloads or uploads files elsewhere.

Large geometry handling:

- Show progress during STL parsing and slicing.
- Use Web Workers for expensive slicing/simulation work once the prototype grows.
- Decimate or simplify display geometry when needed, without changing the exported braid calculation unless explicitly requested.
- Cache generated section data in memory during the session.

Rendering:

- Use Three.js for STL mesh, yarn paths, carrier ring, carriers, and animation.
- Use GPU-friendly line rendering for many yarn paths.
- Provide a timeline scrubber tied to generated simulation frames.
- Allow toggling mesh opacity, carrier visibility, deposited yarns, free yarn spans, and warnings.

Local persistence:

- Project settings can be exported to `.braid.json`.
- G-code can be exported to `.gcode` or `.nc`.
- Simulation cache export is optional and can come later.

## Open Design Questions

- What exact braiding machine will be targeted first?
- What are the workspace, speed, acceleration, and separation limits for the free carriers?
- Does the workpiece move through the braider, or does the braider move over the workpiece?
- What G-code dialect or controller does the machine use?
- How are yarn feed, tension, and carrier RPM controlled?
- Should the first version assume the STL is a mandrel shape or the final outside braid envelope?

## Recommended First Milestone

Build a browser-based prototype that:

- Loads one sample STL.
- Lets the user choose braid axis and target angle.
- Draws braid curves on a translucent mesh.
- Animates a ring of carriers with free thread spans.
- Exports a simple G-code preview.

This milestone validates the core idea: the user can see how the threads are pulled around the part before generating machine instructions.

The follow-up milestone should switch from ring motion to free-carrier motion for branched parts.
