# Local asset library

Assets are stored as project containers and sidecar files on local disks. Library metadata will be indexed in SQLite in the next storage phase; meshes, textures, sources, exports, and checkpoints stay in the filesystem. This avoids database bloat and enables relocation and repair by scanning known library roots.
