"""Mesh AI bare-geometry worker for Hunyuan3D.

The result deliberately has no texture or source-photo projection.  Texture is
handled by a separate worker after the user has approved the mesh.
"""
import argparse
import json
import os
import re
import sys
import traceback

project_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault(
    "HF_HOME",
    os.path.join(project_root, "runtime", "hunyuan3d", "models", "huggingface"),
)
sys.path.insert(0, os.path.dirname(__file__))
sys.path.insert(0, os.path.join(project_root, "runtime", "hunyuan3d", "source"))

import torch
from PIL import Image
from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline


parser = argparse.ArgumentParser()
parser.add_argument("image", nargs="?")
parser.add_argument("output", nargs="?")
parser.add_argument("--steps", type=int, default=40)
parser.add_argument("--resolution", type=int, default=320)
parser.add_argument("--job-id", required=True)
parser.add_argument("--runtime-check", action="store_true", help="Checkpoint indirmeden Hunyuan/GPU worker ortamını doğrula")
args = parser.parse_args()
if not re.fullmatch(r"[a-fA-F0-9-]{36}", args.job_id):
    raise ValueError("Invalid job identifier")

def emit(message_type, **fields):
    print(json.dumps({"type": message_type, "jobId": args.job_id, **fields}, separators=(",", ":")), flush=True)

failure_emitted = False
def fail(code, message):
    global failure_emitted
    failure_emitted = True
    emit("failed", error={"code": code, "message": message})

if args.runtime_check:
    if args.image or args.output:
        parser.error("--runtime-check görsel veya çıktı yolu kabul etmez")
    emit("progress", progress=5, message="Hunyuan3D runtime doğrulanıyor")
    if not torch.cuda.is_available():
        emit("failed", error={"code": "CUDA_UNAVAILABLE", "message": "Hunyuan3D geometri motoru CUDA uyumlu GPU gerektirir."})
        raise SystemExit(1)
    probe = torch.ones((2, 2), device="cuda")
    torch.cuda.synchronize()
    emit(
        "completed",
        result={
            "runtimeCheck": True,
            "modelLoaded": False,
            "torchVersion": torch.__version__,
            "cudaVersion": torch.version.cuda,
            "gpuName": torch.cuda.get_device_name(0),
            "tensorSum": probe.sum().item(),
        },
    )
    raise SystemExit(0)

if not args.image or not args.output:
    parser.error("üretim için image ve output yolları gereklidir")

emit("progress", progress=5, message="Model worker başlatıldı")

try:
    if not torch.cuda.is_available():
        fail("HUNYUAN_CUDA_UNAVAILABLE", "CUDA uyumlu GPU bulunamadı.")
        raise SystemExit(1)

    # Never trigger an implicit model download during a generation job.
    model_root = os.path.join(project_root, "runtime", "hunyuan3d", "models", "Hunyuan3D-2mini")
    checkpoint = os.path.join(model_root, "hunyuan3d-dit-v2-mini-turbo", "model.fp16.safetensors")
    if not os.path.isfile(checkpoint):
        fail("HUNYUAN_CHECKPOINT_MISSING", "Yerel Hunyuan3D shape checkpoint dosyası bulunamadı.")
        raise SystemExit(1)

    try:
        with Image.open(args.image) as source:
            source.verify()
        image = Image.open(args.image).convert("RGBA")
    except Exception:
        fail("HUNYUAN_IMAGE_INVALID", "Seçilen görsel Hunyuan3D tarafından okunamadı.")
        raise

    pipe = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained(
        model_root,
        subfolder="hunyuan3d-dit-v2-mini-turbo",
        device="cuda",
        dtype=torch.float16,
    )
    generator = torch.Generator(device="cuda").manual_seed(20260901)
    try:
        mesh = pipe(
            image=image,
            num_inference_steps=args.steps,
            octree_resolution=args.resolution,
            generator=generator,
        )[0]
        torch.cuda.synchronize()
    except torch.cuda.OutOfMemoryError:
        fail("HUNYUAN_CUDA_OOM", "GPU belleği Hunyuan3D üretimi için yetersiz kaldı.")
        raise
    except RuntimeError as error:
        if "cuda" in str(error).lower() or "cudnn" in str(error).lower():
            fail("HUNYUAN_CUDA_ERROR", "CUDA inference işlemi başarısız oldu.")
        else:
            fail("HUNYUAN_INFERENCE_FAILED", "Hunyuan3D inference başarısız oldu.")
        raise

    emit("progress", progress=95, message="GLB modeli dışa aktarılıyor")
    try:
        os.makedirs(os.path.dirname(args.output), exist_ok=True)
        mesh.export(args.output)
    except Exception:
        fail("HUNYUAN_OUTPUT_FAILED", "GLB modeli dışa aktarılamadı.")
        raise
    emit("completed", result={})
except SystemExit:
    raise
except Exception:
    traceback.print_exc(file=sys.stderr)
    if not failure_emitted and not sys.stdout.closed:
        fail("HUNYUAN_INFERENCE_FAILED", "Hunyuan3D inference worker hata verdi.")
    raise SystemExit(1)
