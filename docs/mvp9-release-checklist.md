# MVP 9 release checklist

- TypeScript typecheck passes.
- Unit tests cover project invariants, materials, QC classification, history, queue priority, and asset search.
- Production renderer and Electron main/preload build pass.
- Real TripoSR generation, GLB export, and GLB-to-OBJ conversion were verified locally.
- Known limitation: TripoSR is single-image; a true multi-view reconstruction adapter remains future work.
- Known limitation: Windows application-control policy blocks the optional texture-atlas extension, so current output uses vertex colors.
