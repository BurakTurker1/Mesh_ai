import argparse
import base64
import importlib.machinery
import importlib.util
import io
import json
import math
import os
import re
import sys
import time
import uuid
from pathlib import Path

import numpy as np
from PIL import Image
from importlib.metadata import version

EXPECTED_VERSIONS = {'numpy': '2.2.6', 'Pillow': '12.3.0', 'scipy': '1.15.3'}
for package, expected in EXPECTED_VERSIONS.items():
    if version(package) != expected:
        raise RuntimeError(f'BAKE_DEPENDENCY_VERSION_MISMATCH:{package}')


def load_uv_worker():
    script = Path(__file__).with_name('uv-mapping-worker.py')
    loader = importlib.machinery.SourceFileLoader('mesh_ai_uv_worker', str(script))
    spec = importlib.util.spec_from_loader(loader.name, loader)
    module = importlib.util.module_from_spec(spec)
    sys.modules[loader.name] = module
    loader.exec_module(module)
    return module


uv_worker = load_uv_worker()
WorkerError = uv_worker.WorkerError


def emit(job_id, kind, **fields):
    print(json.dumps({'type': kind, 'jobId': job_id, **fields}, separators=(',', ':')), flush=True)


def srgb_to_linear(values):
    values = np.asarray(values, dtype=np.float32)
    return np.where(values <= 0.04045, values / 12.92, ((values + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(values):
    values = np.clip(np.asarray(values, dtype=np.float32), 0.0, 1.0)
    return np.where(values <= 0.0031308, values * 12.92, 1.055 * np.power(values, 1.0 / 2.4) - 0.055)


def material_order(document):
    meshes = document.get('meshes', [])
    nodes = document.get('nodes', [])
    scenes = document.get('scenes', [])
    scene_index = document.get('scene', 0)
    roots = scenes[scene_index].get('nodes', []) if isinstance(scene_index, int) and 0 <= scene_index < len(scenes) else list(range(len(nodes)))
    seen_nodes, keys = set(), []

    def visit(index):
        if not isinstance(index, int) or index < 0 or index >= len(nodes) or index in seen_nodes:
            return
        seen_nodes.add(index)
        node = nodes[index]
        mesh_index = node.get('mesh')
        if isinstance(mesh_index, int) and 0 <= mesh_index < len(meshes):
            for primitive in meshes[mesh_index].get('primitives', []):
                if primitive.get('mode', 4) != 4:
                    continue
                key = primitive.get('material', -1)
                if key not in keys:
                    keys.append(key)
        for child in node.get('children', []):
            visit(child)

    for root in roots:
        visit(root)
    if not keys:
        for mesh in meshes:
            for primitive in mesh.get('primitives', []):
                if primitive.get('mode', 4) == 4:
                    key = primitive.get('material', -1)
                    if key not in keys:
                        keys.append(key)
    return {key: f'material-{index}' for index, key in enumerate(keys)}


def read_overrides(path, material_ids):
    if not path:
        return {}
    try:
        payload = json.loads(Path(path).read_text(encoding='utf-8'))
    except Exception as error:
        raise WorkerError('INVALID_MATERIAL_OVERRIDES', 'Kaydedilmiş materyal değerleri okunamadı.') from error
    if not isinstance(payload, list) or len(payload) > 256:
        raise WorkerError('INVALID_MATERIAL_OVERRIDES', 'Materyal düzenleme listesi geçersiz.')
    result = {}
    for item in payload:
        if not isinstance(item, dict):
            raise WorkerError('INVALID_MATERIAL_OVERRIDES', 'Materyal düzenleme kaydı geçersiz.')
        material_id = item.get('materialId')
        color = item.get('baseColor')
        opacity = item.get('opacity')
        if material_id not in material_ids.values() or not isinstance(color, str) or not re.fullmatch(r'#[0-9a-fA-F]{6}', color) or not isinstance(opacity, (int, float)) or not math.isfinite(opacity) or opacity < 0 or opacity > 1:
            raise WorkerError('INVALID_MATERIAL_OVERRIDES', 'Materyal renk veya opaklık değeri geçersiz.')
        if material_id in result:
            raise WorkerError('INVALID_MATERIAL_OVERRIDES', 'Materyal düzenleme kimliği yineleniyor.')
        rgb = [int(color[i:i + 2], 16) / 255.0 for i in (1, 3, 5)]
        result[material_id] = {'baseColorLinear': srgb_to_linear(rgb), 'opacity': float(opacity)}
    return result


def image_bytes(document, binary, image_index):
    images = document.get('images', [])
    if not isinstance(image_index, int) or image_index < 0 or image_index >= len(images):
        raise WorkerError('INVALID_BASE_COLOR_TEXTURE', 'Base Color görsel referansı geçersiz.')
    image = images[image_index]
    if 'uri' in image:
        uri = image['uri']
        if not isinstance(uri, str) or not uri.startswith('data:image/') or ';base64,' not in uri:
            raise WorkerError('UNSUPPORTED_BASE_COLOR_TEXTURE', 'Harici Base Color görseli bu worker’da desteklenmiyor.')
        try:
            return base64.b64decode(uri.split(';base64,', 1)[1], validate=True)
        except Exception as error:
            raise WorkerError('INVALID_BASE_COLOR_TEXTURE', 'Base Color görseli çözülemedi.') from error
    view_index = image.get('bufferView')
    views = document.get('bufferViews', [])
    if not isinstance(view_index, int) or view_index < 0 or view_index >= len(views):
        raise WorkerError('INVALID_BASE_COLOR_TEXTURE', 'GLB içinde gömülü Base Color görseli bulunamadı.')
    view = views[view_index]
    start, length = int(view.get('byteOffset', 0)), int(view.get('byteLength', 0))
    if view.get('buffer', 0) != 0 or start < 0 or length < 1 or start + length > len(binary):
        raise WorkerError('INVALID_BASE_COLOR_TEXTURE', 'Gömülü Base Color görsel aralığı geçersiz.')
    return bytes(binary[start:start + length])


def decode_source_texture(document, binary, material, texture_cache):
    info = material.get('pbrMetallicRoughness', {}).get('baseColorTexture')
    if info is None:
        return None, None
    if not isinstance(info, dict) or info.get('texCoord', 0) != 0 or info.get('extensions'):
        raise WorkerError('UNSUPPORTED_BASE_COLOR_TEXTURE', 'Yalnızca UV0 kullanan Base Color texture destekleniyor.')
    textures = document.get('textures', [])
    texture_index = info.get('index')
    if not isinstance(texture_index, int) or texture_index < 0 or texture_index >= len(textures):
        raise WorkerError('INVALID_BASE_COLOR_TEXTURE', 'Base Color texture tanımı geçersiz.')
    texture = textures[texture_index]
    if 'extensions' in texture:
        raise WorkerError('UNSUPPORTED_BASE_COLOR_TEXTURE', 'Texture extension içeren Base Color girdisi desteklenmiyor.')
    source = texture.get('source')
    if source in texture_cache:
        return texture_cache[source], texture.get('sampler')
    raw = image_bytes(document, binary, source)
    try:
        with Image.open(io.BytesIO(raw)) as decoded:
            decoded.load()
            rgba = np.asarray(decoded.convert('RGBA'), dtype=np.uint8)
    except Exception as error:
        raise WorkerError('INVALID_BASE_COLOR_TEXTURE', 'Base Color görseli PNG/JPEG olarak çözülemedi.') from error
    texture_cache[source] = rgba
    return rgba, texture.get('sampler')


def sample_texture(image, uv, sampler=None):
    height, width, _ = image.shape
    sampler = sampler or {}
    wrap_s, wrap_t = sampler.get('wrapS', 10497), sampler.get('wrapT', 10497)
    def wrap(value, mode):
        if mode == 33071:
            return np.clip(value, 0.0, 1.0)
        if mode == 33648:
            folded = np.mod(value, 2.0)
            return np.where(folded <= 1.0, folded, 2.0 - folded)
        return np.mod(value, 1.0)
    u, v = wrap(uv[:, 0], wrap_s), wrap(uv[:, 1], wrap_t)
    x = u * (width - 1)
    y = (1.0 - v) * (height - 1)
    x0, y0 = np.floor(x).astype(np.int64), np.floor(y).astype(np.int64)
    x1, y1 = np.minimum(x0 + 1, width - 1), np.minimum(y0 + 1, height - 1)
    fx, fy = (x - x0)[:, None], (y - y0)[:, None]
    image_linear = image.astype(np.float32) / 255.0
    c00 = image_linear[y0, x0]
    c10 = image_linear[y0, x1]
    c01 = image_linear[y1, x0]
    c11 = image_linear[y1, x1]
    sampled = c00 * (1 - fx) * (1 - fy) + c10 * fx * (1 - fy) + c01 * (1 - fx) * fy + c11 * fx * fy
    sampled[:, :3] = srgb_to_linear(sampled[:, :3])
    return sampled


def color_attribute(document, binary, entry):
    accessor_index = entry['primitive'].get('attributes', {}).get('COLOR_0')
    if accessor_index is None:
        return np.ones((len(entry['positions']), 4), dtype=np.float32)
    values, accessor, _ = uv_worker.read_accessor(document, binary, accessor_index)
    if values.shape[0] != len(entry['positions']) or values.shape[1] not in (3, 4):
        raise WorkerError('INVALID_VERTEX_COLOR', 'COLOR_0 biçimi POSITION ile eşleşmiyor.')
    if values.dtype.kind in 'ui':
        if not accessor.get('normalized', False):
            raise WorkerError('INVALID_VERTEX_COLOR', 'Tamsayı COLOR_0 normalized olarak işaretli değil.')
        maximum = np.iinfo(values.dtype).max
        colors = values.astype(np.float32) / float(maximum)
    elif values.dtype.kind == 'f':
        colors = values.astype(np.float32)
    else:
        raise WorkerError('INVALID_VERTEX_COLOR', 'COLOR_0 veri türü desteklenmiyor.')
    if colors.shape[1] == 3:
        colors = np.column_stack((colors, np.ones(len(colors), dtype=np.float32)))
    if not np.isfinite(colors).all():
        raise WorkerError('INVALID_VERTEX_COLOR', 'COLOR_0 sonlu olmayan değer içeriyor.')
    return np.clip(colors, 0.0, 1.0)


def rasterize(document, binary, entries, materials, overrides, resolution, padding, job_id):
    height = width = resolution
    pixels = np.zeros((height, width, 4), dtype=np.uint8)
    covered = np.zeros((height, width), dtype=bool)
    owners = np.full((height, width), -2, dtype=np.int32)
    material_ids = material_order(document)
    override_by_index = {index: overrides.get(material_ids.get(index, material_ids.get(-1, ''))) for index in range(-1, len(materials))}
    texture_cache, decoded_textures, material_rgba, used_materials = {}, {}, {}, set()
    has_transparency = False
    transparent_materials = set()
    total_faces = sum(len(entry['faces']) for entry in entries)
    processed = 0
    step = max(1, total_faces // 20)
    for entry in entries:
        material_index = entry['primitive'].get('material', -1)
        if material_index != -1 and (not isinstance(material_index, int) or material_index < 0 or material_index >= len(materials)):
            raise WorkerError('INVALID_MATERIAL', 'Primitive material indeksi geçersiz.')
        material = materials[material_index] if material_index >= 0 else {}
        pbr = material.get('pbrMetallicRoughness', {})
        factor = pbr.get('baseColorFactor', [1.0, 1.0, 1.0, 1.0])
        if not isinstance(factor, list) or len(factor) != 4 or not all(isinstance(value, (int, float)) and math.isfinite(value) and 0 <= value <= 1 for value in factor):
            raise WorkerError('INVALID_MATERIAL', 'Base Color factor geçersiz.')
        override = override_by_index.get(material_index)
        factor_linear = np.asarray(factor[:3], dtype=np.float32)
        if override:
            factor_linear = override['baseColorLinear']
        factor_alpha = float(factor[3]) * (override['opacity'] if override else 1.0)
        material_image, sampler_index = decode_source_texture(document, binary, material, texture_cache)
        sampler = document.get('samplers', [])[sampler_index] if isinstance(sampler_index, int) and 0 <= sampler_index < len(document.get('samplers', [])) else None
        vertex_colors = color_attribute(document, binary, entry)
        if material_index not in material_rgba:
            material_rgba[material_index] = factor_linear
            used_materials.add(material_index)
        material_owner = material_index
        uv = np.asarray(entry['uv'], dtype=np.float32)
        if uv.shape != (len(entry['positions']), 2) or not np.isfinite(uv).all() or uv.min() < -1e-6 or uv.max() > 1.000001:
            raise WorkerError('INVALID_UV', 'Bake için UV0 koordinatları eksik, sonlu değil veya atlas sınırı dışında.')
        for face_index, face in enumerate(entry['faces']):
            face_uv = uv[face]
            face_colors = vertex_colors[face]
            screen = np.column_stack((face_uv[:, 0] * resolution, (1.0 - face_uv[:, 1]) * resolution))
            x_min = max(0, int(math.floor(screen[:, 0].min())))
            x_max = min(width - 1, int(math.ceil(screen[:, 0].max())))
            y_min = max(0, int(math.floor(screen[:, 1].min())))
            y_max = min(height - 1, int(math.ceil(screen[:, 1].max())))
            if x_min > x_max or y_min > y_max:
                processed += 1
                continue
            denominator = ((screen[1, 1] - screen[2, 1]) * (screen[0, 0] - screen[2, 0]) + (screen[2, 0] - screen[1, 0]) * (screen[0, 1] - screen[2, 1]))
            if not math.isfinite(denominator) or abs(denominator) < 1e-12:
                processed += 1
                continue
            grid_x, grid_y = np.meshgrid(np.arange(x_min, x_max + 1, dtype=np.float32) + 0.5, np.arange(y_min, y_max + 1, dtype=np.float32) + 0.5)
            w0 = ((screen[1, 1] - screen[2, 1]) * (grid_x - screen[2, 0]) + (screen[2, 0] - screen[1, 0]) * (grid_y - screen[2, 1])) / denominator
            w1 = ((screen[2, 1] - screen[0, 1]) * (grid_x - screen[2, 0]) + (screen[0, 0] - screen[2, 0]) * (grid_y - screen[2, 1])) / denominator
            w2 = 1.0 - w0 - w1
            valid = (w0 >= -1e-5) & (w1 >= -1e-5) & (w2 >= -1e-5)
            if not np.any(valid):
                processed += 1
                continue
            iy, ix = np.nonzero(valid)
            px, py = ix + x_min, iy + y_min
            weights = np.column_stack((w0[valid], w1[valid], w2[valid])).astype(np.float32)
            prior = covered[py, px]
            if np.any(prior & (owners[py, px] != material_owner)):
                raise WorkerError('UV_MATERIAL_OVERLAP', 'Farklı materyaller UV atlasında aynı texel alanını kullanıyor; bake güvenli biçimde durduruldu.')
            interpolated = weights @ face_colors
            interpolated[:, :3] *= factor_linear[None, :]
            interpolated[:, 3] *= factor_alpha
            if material_image is not None:
                tex_uv = weights @ face_uv
                sampled = sample_texture(material_image, tex_uv, sampler)
                interpolated *= sampled
            linear_rgb = np.clip(interpolated[:, :3], 0.0, 1.0)
            encoded = np.column_stack((linear_to_srgb(linear_rgb), np.clip(interpolated[:, 3], 0.0, 1.0)))
            pixels[py, px] = np.clip(np.round(encoded * 255), 0, 255).astype(np.uint8)
            covered[py, px] = True
            owners[py, px] = material_owner
            if np.any(interpolated[:, 3] < 0.999):
                has_transparency = True
                transparent_materials.add(material_index)
            processed += 1
            if processed % step == 0 or processed == total_faces:
                emit(job_id, 'progress', progress=min(78, 20 + int(55 * processed / max(total_faces, 1))), message=f'Üçgenler Base Color atlasına işleniyor ({processed}/{total_faces})')
    painted = int(covered.sum())
    if painted == 0:
        raise WorkerError('EMPTY_BAKE', 'UV atlasına yazılabilecek renkli texel bulunamadı.')
    emit(job_id, 'progress', progress=82, message=f'{padding} px texture padding uygulanıyor')
    dilation_has_transparency = uv_worker.dilate_texture(pixels, covered, padding)
    has_transparency = has_transparency or dilation_has_transparency
    return pixels, covered, painted, used_materials, has_transparency, transparent_materials, material_ids


def append_bytes(binary, payload):
    while len(binary) % 4:
        binary.append(0)
    offset = len(binary)
    binary.extend(payload)
    return offset, len(payload)


def attach_texture(document, binary, materials, material_ids, used_materials, image_png, has_transparency, transparent_materials):
    image_offset, image_length = append_bytes(binary, image_png)
    view_index = len(document.setdefault('bufferViews', []))
    document['bufferViews'].append({'buffer': 0, 'byteOffset': image_offset, 'byteLength': image_length})
    image_index = len(document.setdefault('images', []))
    document['images'].append({'name': 'Mesh AI Base Color Bake', 'bufferView': view_index, 'mimeType': 'image/png'})
    texture_index = len(document.setdefault('textures', []))
    document['textures'].append({'source': image_index, 'name': 'Mesh AI Base Color Bake'})
    baked_ids = []
    for material_index in used_materials:
        if material_index < 0:
            continue
        material = materials[material_index]
        pbr = material.setdefault('pbrMetallicRoughness', {})
        pbr['baseColorFactor'] = [1.0, 1.0, 1.0, 1.0]
        pbr['baseColorTexture'] = {'index': texture_index, 'texCoord': 0}
        if material_index in transparent_materials and material.get('alphaMode', 'OPAQUE') == 'OPAQUE':
            material['alphaMode'] = 'BLEND'
        baked_ids.append(material_ids[material_index])
    # A missing material uses the glTF default white material; add an explicit PBR material for the atlas.
    if -1 in used_materials:
        materials.append({'name': 'Baked Base Color', 'pbrMetallicRoughness': {'baseColorFactor': [1, 1, 1, 1], 'baseColorTexture': {'index': texture_index, 'texCoord': 0}}, **({'alphaMode': 'BLEND'} if -1 in transparent_materials else {})})
        default_index = len(materials) - 1
        for mesh in document.get('meshes', []):
            for primitive in mesh.get('primitives', []):
                if primitive.get('mode', 4) == 4 and 'material' not in primitive:
                    primitive['material'] = default_index
        baked_ids.append(material_ids[-1])
    document['buffers'][0]['byteLength'] = len(binary)
    return baked_ids


def run(input_path, output_path, png_path, job_id, resolution, padding, overrides_path):
    started = time.perf_counter()
    sampler = uv_worker.PeakWorkingSet()
    sampler.start()
    try:
        source = Path(input_path).read_bytes()
        document, binary, chunks, json_chunk = uv_worker.parse_glb(source)
        entries = uv_worker.primitive_entries(document, binary)
        materials = document.setdefault('materials', [])
        material_ids = material_order(document)
        overrides = read_overrides(overrides_path, material_ids)
        emit(job_id, 'progress', progress=10, message='GLB UV, material ve vertex color verileri denetleniyor')
        pixels, covered, painted, used_materials, has_transparency, transparent_materials, material_ids = rasterize(document, binary, entries, materials, overrides, resolution, padding, job_id)
        png = io.BytesIO()
        Image.fromarray(pixels, mode='RGBA').save(png, format='PNG', optimize=True)
        png_bytes = png.getvalue()
        output_document = json.loads(json.dumps(document))
        output_binary = bytearray(binary)
        output_materials = output_document.setdefault('materials', [])
        baked_ids = attach_texture(output_document, output_binary, output_materials, material_ids, used_materials, png_bytes, has_transparency, transparent_materials)
        for chunk in chunks:
            if chunk[0] == 0x004E4942:
                chunk[1] = output_binary
        encoded = json.dumps(output_document, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
        while len(encoded) % 4:
            encoded += b' '
        json_chunk[1] = bytearray(encoded)
        output_glb = uv_worker.build_glb(chunks)
        Path(output_path).write_bytes(output_glb)
        Path(png_path).write_bytes(png_bytes)
        sampler.close()
        result = {
            'glbPath': str(output_path), 'texturePath': str(png_path),
            'resolution': resolution, 'paddingPixels': padding,
            'meshCount': len(entries), 'faceCount': sum(len(entry['faces']) for entry in entries),
            'paintedPixelCount': painted, 'bakedMaterialIds': baked_ids,
            'hasTransparency': has_transparency,
            'elapsedMs': int((time.perf_counter() - started) * 1000),
            'peakWorkingSetBytes': sampler.peak,
        }
        emit(job_id, 'completed', result=result)
    except WorkerError as error:
        Path(output_path).unlink(missing_ok=True)
        Path(png_path).unlink(missing_ok=True)
        emit(job_id, 'failed', error={'code': error.code, 'message': str(error)[:240]})
        raise
    except Exception as error:
        Path(output_path).unlink(missing_ok=True)
        Path(png_path).unlink(missing_ok=True)
        emit(job_id, 'failed', error={'code': 'TEXTURE_BAKE_FAILED', 'message': ('Base Color bake başarısız: ' + str(error))[:240]})
        raise
    finally:
        sampler.close()


def self_test():
    # Test generation/round-trip is provided by the TypeScript GLTFExporter fixture test.
    return 0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('input')
    parser.add_argument('output')
    parser.add_argument('png')
    parser.add_argument('--job-id', required=True)
    parser.add_argument('--resolution', type=int, default=1024, choices=[512, 1024, 2048])
    parser.add_argument('--padding', type=int)
    parser.add_argument('--overrides')
    args = parser.parse_args()
    if not re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}', args.job_id, re.I):
        parser.error('geçerli --job-id gereklidir')
    padding = args.padding if args.padding is not None else max(2, int(math.ceil(args.resolution * 0.005)))
    if padding < 0 or padding > 32:
        parser.error('padding 0 ile 32 piksel arasında olmalıdır')
    try:
        run(args.input, args.output, args.png, args.job_id, args.resolution, padding, args.overrides)
        return 0
    except Exception:
        return 1


if __name__ == '__main__':
    sys.exit(main())
