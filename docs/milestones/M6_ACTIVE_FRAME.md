# M6: Active Frame Format

**State:** Planned
**Goal:** Bake a turntable's motion-vector passes into a one-file tiered ActiveFrame `.af` (port of the `motion-vector-showcase` Blender packer).

## Relations
- Depends on: [M1](M1_CORE_SHELL.md)
- Enables: none

## Requirements
- [ ] R1: Port `blender_addon/motion_vector_bake/` packers (`pack_af.py`, `pack_atlas.py`) to Rust; passes are rendered in-app instead of in Blender
- [ ] R2: Passes: colour, alpha, motion, normals (X|Y), ORM, plus the camera clip
- [ ] R3: One-file `.af`: atlas layout, mobile (0.75×) and desktop (1×) tiers, manifest and camera clip inside
- [ ] R4: Per-channel `.af` + `_meta.json` mode, and KTX2 2D-array stacks via M3
- [ ] R5: Packer steps kept: interior alpha median filter, full-range BT.709 grey data tiles, bottom-up frames
- [ ] R6: Warns when the atlas side passes 4,096 px

## Verification (built right)
- [ ] V1: Output loads in `ActiveFrameLoader` and upstream ActiveFrame's player (tier 0)
- [ ] V2: Pouch bake size and PSNR are within 5% of `docs/AF_FORMAT_UPDATE.md`

## Validation (built the right thing)
- [ ] VA1: Owner swaps a showcase product for a mega-baker bake; it looks the same

## Log
- 2026-12-14: Created
- 2026-12-14: Source set to motion-vector-showcase; open: H.264 encoder (x264 for CABAC + ROI vs WebCodecs)
- 2026-12-14: Decision: all rendering in-app with WebGPU; outputs target WebGPU/WebGL runtimes
