# Mesh AI architecture

Mesh AI uses an Electron shell, a React + TypeScript interface, and a Three.js viewport. This combination provides a productive Windows desktop baseline, strong filesystem and process integration, a responsive web-rendered UI, and a GPU-accelerated 3D preview. Three.js uses WebGL now, while keeping a migration path to WebGPU.

The application is local-first. The main process owns OS access, file dialogs, `.my3d` packaging, and hardware inspection. The renderer is isolated by Electron's context bridge and cannot use Node APIs directly.

## Modules

- **UI:** React workspace pages: dashboard, creation, library, jobs, and settings.
- **Project system:** `.my3d` is a versioned ZIP container with `project.json`, source references, mesh, textures, history, checkpoints, and export folders.
- **AI engines:** adapters are deliberately separate from UI. A production engine must declare its model path, license, hardware needs, and availability. Until installed, the UI reports *Engine unavailable*; it never presents mock geometry as AI output.
- **Viewport:** Three.js owns orbit, pan, zoom, grid, material lighting, and mesh statistics. It will accept generated GLB/GLTF assets from an engine adapter.
- **Library and metadata:** binary assets belong on the filesystem/container; future index data belongs in SQLite rather than a binary database column.

## Why this stack

Electron has direct Windows integration while retaining a practical path to Linux and macOS. React/TypeScript offers a typed modular UI. Three.js exposes mature WebGL rendering and a documented WebGPU direction. Python/PyTorch engines remain optional external adapters, because PyTorch supports Windows CUDA setups but model installation and licenses must be explicit.

## AI model policy

No model is bundled by default. Before a production adapter is added, its current license, Windows compatibility, GPU support, VRAM needs, weights source, and redistribution constraints must be reviewed. `Mock3DEngine` is allowed only in development and must be labelled as such.
