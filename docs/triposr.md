# TripoSR engine

Mesh AI's initial real generation engine is TripoSR. It is an MIT-licensed, single-image reconstruction model. The official source is vendored at `engines/TripoSR`; model weights are downloaded by TripoSR on its first successful production run and stay local in the runtime cache. Mesh AI installs its own minimal inference requirements and does not install TripoSR's separate Gradio demo dependencies.

## Setup

1. Install Python 3.10: `winget install Python.Python.3.10`
2. From the project root, run: `powershell -ExecutionPolicy Bypass -File scripts/setup-triposr.ps1`
3. In Mesh AI, add one source image and choose **Yerel üretime ekle**.

The current PC has an RTX 4070 with 12 GB VRAM, above TripoSR's documented ~6 GB single-image default requirement. TripoSR is intentionally used only for single-image mode. Multi-image jobs remain a future photogrammetry/reconstruction adapter.

## Windows çalışma notu

Bu bilgisayardaki Uygulama Denetimi bazı üçüncü taraf ikili uzantıları engelliyor. Bu nedenle Mesh AI varsayılan üretimde arka plan kaldırmayı ve doku atlası pişirmeyi kapatır; sade/tek renk arka planlı bir görsel kullanın. Model çıkarımı RTX GPU üzerinde çalışır; marching-cubes aşaması CPU uyumlu uzantıyla tamamlanır. Çıktı vertex renkli yerel GLB dosyasıdır.

## Training-data readiness

Generated assets retain source paths, engine/model identifiers, settings, timestamps, and output paths in the project document. This provenance makes later dataset export traceable. Source images are **not** training data by default: a future dataset exporter must require explicit per-project consent, exclude copyrighted/unowned sources, and create a manifest with license and consent fields.
