# Allonic Interview Strategy

## Goal

Use this project as a focused portfolio artifact for Allonic's Software Engineer / robotics manufacturing platform work.

Allonic's careers page describes a software role building the platform that turns high-level robotic concepts into manufacturable braided structures, with work spanning low-level braiding algorithms, hardware control, frontend tooling, Rust, React, TypeScript, computational geometry, graphics, and real-world hardware interfaces.

This POC should therefore demonstrate:

- Computational geometry: STL slicing, contour extraction, branch detection.
- Braiding algorithms: braid angle, carrier allocation, over/under path generation.
- Manufacturing thinking: warnings, feasibility checks, machine limits, G-code/program export.
- Visualization: showing how threads are pulled during fabrication.
- Systems thinking: separating geometry, braid architecture, machine model, simulation, and postprocessing.

## Project Pitch

> I built a browser-based prototype for algorithmic braiding: it loads an STL, slices it into cross-sections, detects branched geometry like fingers, generates braid paths, previews carrier/thread motion, and exports an initial machine-program representation. The goal is to explore how high-level robot body geometry could be translated into manufacturable braided structures.

## Why It Matches Allonic

Allonic describes 3D Tissue Braiding as a way to produce complex, multifunctional robotic structures in a single automated process. Their Software Engineer role explicitly mentions design tools, braiding algorithms, hardware control, frontend experiences, computational geometry, graphics, and software that interfaces with physical machines.

This project sits directly at that boundary:

```text
robot geometry
  -> braid topology
  -> machine-aware path planning
  -> process simulation
  -> controller output
```

## What To Build Next

Priority 1: make the hand example convincing.

- Load the realistic hand STL.
- Detect five finger branch tracks.
- Generate separate braid passes per finger. Done in the POC for detected branch contours.
- Show branch labels and carrier groups. Done with the branch summary panel.
- Export a branch-program JSON preview. Done for `Separate branches` mode.

Priority 2: show algorithmic maturity.

- Display local braid angle along each branch.
- Show carrier assignment per branch.
- Add coverage estimate per branch.
- Add impossible-geometry warnings: severe undercuts, branch merge ambiguity, low carrier count.

Priority 3: show engineering maturity.

- Convert the prototype to Vite + TypeScript.
- Move geometry code into tested modules.
- Add sample STL fixtures.
- Add a clean GitHub Pages deployment.
- Record a short demo video.

## Demo Script

1. Start with a simple tube-like mandrel.
2. Show how braid angle changes the helix.
3. Generate simple `Z/A` machine code.
4. Switch to a hand model.
5. Explain why naive slicing braids the fingers together.
6. Enable separate branch mode.
7. Show five separate branch passes.
8. Explain how this would evolve into free-carrier path planning.

## Interview Talking Points

- A ring braider is a constrained machine; a free-carrier braider turns the problem into multi-agent path planning.
- For tube-like parts, braid generation is close to helical surface parameterization.
- For hands and branching geometries, the braid front becomes a graph, not a single curve.
- The slicer should use an intermediate machine program before final G-code, because carrier hardware may not map cleanly to standard CNC axes.
- The hardest problems are not rendering paths; they are branch events, carrier reassignment, collision checking, tension, and manufacturability.

## Sources

- Allonic careers: https://allonic.co/careers
- Allonic homepage / technology overview: https://www.allonic.co/
- Allonic about page: https://allonic.co/about
