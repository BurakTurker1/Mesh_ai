# AI engines

Production engines are not bundled in this MVP. Each adapter must expose separate services for detection, segmentation, image processing, reconstruction, texture/material generation, mesh optimization, and quality control. The adapter registry must record the model version, weights location, license, GPU/CUDA compatibility, VRAM estimate, and readiness status.

The user interface must never imply that the viewport's procedural preview is an AI-generated result. When an engine is absent, jobs remain waiting and clearly state `Engine unavailable`.
