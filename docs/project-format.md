# `.my3d` format

`.my3d` is a ZIP container. Version 1 contains a root `project.json` carrying the `formatVersion`, project metadata, source image references, generation settings, scale, edits, and engine state. It reserves `metadata/`, `models/`, `textures/`, `history/`, and `checkpoints/` for portable project contents.

Readers must reject a missing `project.json` and use the format version to select a migration before opening future containers.
