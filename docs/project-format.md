# `.my3d` project format

`.my3d` is a ZIP container. The reader continues to accept existing version 1 projects and the writer keeps the `formatVersion: 1` contract. New project metadata is additive so older project readers can ignore fields they do not understand.

## `project.json`

- `formatVersion`: container document version (`1`). Unsupported versions are rejected.
- `projectId`: stable UUID for newly created projects. For older documents without an ID, Mesh AI derives a stable ID from the project path and existing metadata; the ID is written on the next save.
- `applicationVersion`: Mesh AI version that last saved the document.
- `metadata`: project `name`, `createdAt`, and `updatedAt` (modified date).
- `sceneData`: reserved `{ version: 1, objects: [] }` placeholder. Mesh scene editing is not implemented; non-empty scene object lists are rejected rather than treated as supported.
- Project settings are the existing `generationMode`, `quality`, `polygonTarget`, `textureMode`, `scale`, `training`, and `focus` values.
- Asset references are the existing `sources`, `generation`, and `batchGenerations` fields. Source images are references only; they are not copied into the project container.
- `edits`, `engine`, `material`, and `qualityReport` retain the existing application fields when present.

The container reserves `metadata/`, `models/`, `textures/`, `history/`, and `checkpoints/`. Current saves include placeholder entries in these folders but do not yet make source media or generated artifacts portable. The project reader applies the archive limits in `electron/project-archive.ts`, validates project metadata, and does not extract archive contents.

## Compatibility

When opening a v1 project that predates `projectId`, `applicationVersion`, or `sceneData`, the app fills those fields in memory. Existing settings, sources, and generation metadata are preserved. The next save writes the additive fields while retaining format version 1. Missing, malformed, unsupported-version, and unsupported non-empty scene data are reported as project errors.

## Recent projects

The application stores up to 10 recent project paths in its Electron `userData` directory, separate from `.my3d`. The project list validates each entry at display time and labels missing and invalid files. Opening a recent project uses a main-process ID lookup and revalidates the path and archive; renderer-supplied paths are not used.

## Storage backends

Project files and recent-project metadata use the filesystem. SQLite is not installed or used in the current repository. The existing local asset library uses its own `library/index.json` file; this M02 project workflow does not add another library or database mechanism.
