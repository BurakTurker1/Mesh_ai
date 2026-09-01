"""Mesh AI bare-geometry worker for Hunyuan3D.

The result deliberately has no texture or source-photo projection.  Texture is
handled by a separate worker after the user has approved the mesh.
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))

import torch
from PIL import Image
from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline


parser = argparse.ArgumentParser()
parser.add_argument("image")
parser.add_argument("output")
parser.add_argument("--steps", type=int, default=40)
parser.add_argument("--resolution", type=int, default=320)
args = parser.parse_args()

if not torch.cuda.is_available():
    raise RuntimeError("Hunyuan3D geometri motoru CUDA uyumlu GPU gerektirir.")

# The mini-turbo shape checkpoint keeps the geometry-only job within a 12 GB GPU.
pipe = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained(
    "tencent/Hunyuan3D-2mini",
    subfolder="hunyuan3d-dit-v2-mini-turbo",
    device="cuda",
    dtype=torch.float16,
)
image = Image.open(args.image).convert("RGBA")
generator = torch.Generator(device="cuda").manual_seed(20260901)
mesh = pipe(
    image=image,
    num_inference_steps=args.steps,
    octree_resolution=args.resolution,
    generator=generator,
)[0]
os.makedirs(os.path.dirname(args.output), exist_ok=True)
mesh.export(args.output)
print(args.output)
