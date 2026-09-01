import sys
import numpy as np
import trimesh
from PIL import Image

mesh_path, image_path, output_glb, output_palette = sys.argv[1:]
mesh = trimesh.load(mesh_path, force='mesh')
image = Image.open(image_path).convert('RGB').resize((96, 96))
palette_image = image.quantize(colors=8, method=Image.Quantize.MEDIANCUT).convert('RGB')
colors = np.asarray(palette_image).reshape(-1, 3)
palette = np.unique(colors, axis=0)
if len(palette) == 0:
    palette = np.array([[185, 194, 207]], dtype=np.uint8)
vertices = np.asarray(mesh.vertices)
extent = np.maximum(vertices.max(axis=0) - vertices.min(axis=0), 1e-6)
normalized = (vertices - vertices.min(axis=0)) / extent
pattern = np.floor((normalized[:, 0] * 5.0 + normalized[:, 1] * 3.0 + normalized[:, 2] * 4.0) * len(palette)).astype(int) % len(palette)
vertex_colors = np.column_stack((palette[pattern], np.full(len(vertices), 255, dtype=np.uint8)))
mesh.visual = trimesh.visual.ColorVisuals(mesh=mesh, vertex_colors=vertex_colors)
mesh.export(output_glb)
swatch = Image.new('RGB', (len(palette) * 64, 64))
for index, color in enumerate(palette):
    swatch.paste(tuple(map(int, color)), (index * 64, 0, (index + 1) * 64, 64))
swatch.save(output_palette)
