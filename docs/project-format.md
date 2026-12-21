# `.my3d` project format

`.my3d` is a bounded ZIP container. The reader accepts legacy version 1 and current version 2 projects. The writer emits version 2 when embedding generated model data.

## `project.json`

- `formatVersion`: container document version (`1` or `2`). Unsupported versions are rejected. Version 1 remains readable; saving upgrades it to version 2.
- `projectId`: stable UUID for newly created projects. For older documents without an ID, Mesh AI derives a stable ID from the project path and existing metadata; the ID is written on the next save.
- `applicationVersion`: Mesh AI version that last saved the document.
- `metadata`: project `name`, `createdAt`, and `updatedAt` (modified date).
- `sceneData`: reserved `{ version: 1, objects: [] }` placeholder. Mesh scene editing is not implemented; non-empty scene object lists are rejected rather than treated as supported.
- Project settings are the existing `generationMode`, `quality`, `polygonTarget`, `textureMode`, optional `uvResolution` (512, 1024, or 2048; defaults to 1024 for older projects), `scale`, `training`, and `focus` values.
- Asset references are the existing `sources`, `generation`, and `batchGenerations` fields. Source images are references only; they are not copied into the project container.
- `edits`, `engine`, `material`, and `qualityReport` retain the existing application fields when present.

The container reserves `metadata/`, `models/`, `textures/`, `history/`, and `checkpoints/`. Version 2 can reference generated mesh files through `generation.archiveAsset` (and a texture result's `archiveAsset`). Each asset is stored at `models/<sha256>.glb`, with byte size and SHA-256 recorded in project metadata. The reader checks the metadata reference, bounded archive entry, CRC, GLB header, and SHA-256 before exposing bytes; it does not extract archive contents. Individual assets are capped at 100 MiB and the archive and expanded payload at 128 MiB, with at most 256 entries and compression ratio 100. ZIP validation buffers the bounded archive in memory.

## Compatibility

When opening a v1 project that predates `projectId`, `applicationVersion`, or `sceneData`, the app fills those fields in memory. Existing settings, sources, and generation metadata are preserved. The next save writes the additive fields and upgrades the document to version 2. Missing, malformed, unsupported-version, and unsupported non-empty scene data are reported as project errors.

## Recent projects

The application stores up to 10 recent project paths in its Electron `userData` directory, separate from `.my3d`. The project list validates each entry at display time and labels missing and invalid files. Opening a recent project uses a main-process ID lookup and revalidates the path and archive; renderer-supplied paths are not used.

## Storage backends

Project files and recent-project metadata use the filesystem. SQLite is not installed or used in the current repository. The existing local asset library uses its own `library/index.json` file; this M02 project workflow does not add another library or database mechanism.
