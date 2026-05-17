# Braiding Modeling System and Slicer

## Goal

Build a modeling system and slicer for CNC braiding machines that can preview how threads are pulled, crossed, tensioned, and deposited onto a mandrel before generating machine instructions.

The system should model both:

- The discrete carrier choreography: where each bobbin/carrier goes, when it crosses, and what machine state caused that movement.
- The continuous thread geometry: how each yarn segment is pulled through space, where it contacts the mandrel, and how braid angle, pitch, and coverage evolve.

## Core Concept

A braiding slicer is not only a surface slicer. It is a coupled simulator:

```text
machine state
  -> carrier positions
  -> thread pull directions
  -> mandrel contact curves
  -> braid architecture
  -> machine commands
```

The important visual question is:

```text
For every point in time, where is each thread being pulled from, where is it anchored,
what does it cross over or under, and where does it land on the workpiece?
```

## Modeling Layers

### 1. Machine Model

Represents the physical braider.

For a circular maypole-style machine:

- Horn gears
- Carrier slots
- Track intersections
- Switches
- Carrier count
- Machine speed limits
- Collision constraints

For a robot-assisted overbraider:

- Carrier ring pose
- Mandrel pose
- Robot/takeup axis
- Feed eye positions
- Workpiece frame

For the target free-carrier machine:

- Independent carrier poses on a 2D carrier plane
- Per-carrier branch assignment
- Local contour frames for arm, palm, and finger regions
- Carrier separation and keep-out limits
- Planned transfer moves at braid-front split and merge events

Suggested data:

```ts
type Machine = {
  carriers: Carrier[];
  tracks: TrackGraph;
  switches: Switch[];
  limits: MachineLimits;
};
```

### 2. Carrier State Model

Tracks each carrier as a token moving through the machine.

```ts
type CarrierState = {
  id: string;
  trackNode: string;
  side: "clockwise" | "counterclockwise" | "axial";
  yarnId: string;
};
```

The first simulator should step carriers through a known braid pattern before trying to solve arbitrary paths.

### 3. Thread Geometry Model

A thread is a time-varying curve. At minimum, model it as a polyline:

```text
carrier feed point -> free span -> mandrel contact point -> already deposited path
```

Later, this can become a physical model with tension, friction, bending stiffness, and contact constraints.

Suggested data:

```ts
type YarnSegment = {
  yarnId: string;
  points: Vec3[];
  tension?: number;
  contact?: ContactState;
  overUnder?: CrossingState[];
};
```

### 4. Mandrel Model

The mandrel is the form being braided over.

Start simple:

- Cylinder
- Tapered cylinder
- Parametric surface of revolution

Then extend to:

- Imported mesh
- Centerline plus radial profile
- Arbitrary CAD surface

The slicer needs local circumference/perimeter to compute braid angle and coverage.

### 5. Braid Architecture Model

Describes what structure is desired.

Examples:

- 1-over-1 biaxial braid
- 2-over-2 braid
- Triaxial braid
- Variable braid angle
- Local reinforcement zones
- Pattern transitions

```ts
type BraidSpec = {
  pattern: "1x1" | "2x2" | "triaxial" | "custom";
  targetAngleByZ: Curve1D;
  yarnWidth: number;
  carrierCount: number;
};
```

## Slicer Responsibilities

The slicer should produce a time-based program, not just static geometry.

Inputs:

- Machine definition
- Mandrel geometry
- Desired braid architecture
- Yarn/material properties
- Process settings

Outputs:

- Carrier path schedule
- Switch state schedule
- Takeup speed profile
- Mandrel or robot motion
- Visual thread simulation
- Machine program/postprocessed commands

## Thread Pull Visualization

The visualization should show:

- Active carrier positions
- Thread free spans from carriers to braid point
- Deposited yarn paths on the mandrel
- Over/under crossings
- Braid angle at the current position
- Tension or slack state if modeled
- Collision/contact warnings

Useful views:

- 3D machine and mandrel view
- Flattened mandrel surface view
- Carrier permutation diagram
- Timeline/scrubber
- Cross-section view at current braid front

## First Practical MVP

Use a circular braider and cylindrical mandrel to establish the visual language, then treat the branched hand workflow as an ideal free-2D-carrier planner rather than a ring-braider problem.

Implement:

1. Parametric mandrel: radius, length.
2. Carrier ring: N clockwise and N counterclockwise carriers.
3. Time stepping simulation.
4. Braid angle from carrier angular speed and takeup speed.
5. Yarn curves drawn from carrier feed points to mandrel contact points.
6. Deposited helical yarn paths.
7. Timeline scrubber/playback.

Skip initially:

- Full horn gear collision solving
- Tension physics
- Arbitrary mesh mandrels
- Real controller output
- Automatic switch planning

This MVP proves the core visual language: how threads are pulled and deposited.

## Suggested Architecture

```text
src/
  core/
    math.ts
    mandrel.ts
    braidSpec.ts
    simulator.ts
    slicer.ts
  machine/
    circularBraider.ts
    carrier.ts
    constraints.ts
  visualize/
    scene.ts
    yarnRenderer.ts
    mandrelRenderer.ts
  post/
    gcode.ts
    genericMachineProgram.ts
```

## Simulation Loop

```text
for each timestep:
  update carrier angular positions
  update takeup position
  compute current braid front
  project yarn contact points onto mandrel
  append deposited yarn samples
  detect crossing order
  emit frame state
```

For a cylinder:

```text
theta(t) = theta0 + carrierDirection * omega * t
z(t) = takeupSpeed * t
x = radius * cos(theta)
y = radius * sin(theta)
```

This creates the deposited helical paths.

## Later Advanced Solver

Once the visual simulator works, add a discrete machine planner:

```text
desired crossing schedule
  -> root-to-branch carrier assignment
  -> free 2D carrier trajectory plan
  -> collision check
  -> executable carrier schedule
```

This is where the system becomes a real slicer for programmable CNC braiding, rather than only a braid preview tool.

## Development Strategy

Build in this order:

1. Visual simulator for idealized circular braiding.
2. Pattern and braid angle controls.
3. Export/import JSON programs.
4. Free 2D carrier model for continuous arm-to-branch paths.
5. Collision and feasibility checks.
6. Controller postprocessor.
7. Tension/contact physics.
8. Optional ring/horn-gear machine models.

The early product should feel like a braid motion microscope. The later product becomes a slicer/compiler.
