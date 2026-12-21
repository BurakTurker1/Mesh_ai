import argparse
import ctypes
import json
import math
import os
import re
import struct
import sys
import threading
import time
import uuid
from pathlib import Path

import numpy as np
import xatlas
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt


COMPONENTS = {5120: ('i1', 1), 5121: ('u1', 1), 5122: ('<i2', 2), 5123: ('<u2', 2), 5125: ('<u4', 4), 5126: ('<f4', 4)}
TYPE_WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT2': 4, 'MAT3': 9, 'MAT4': 16}


class WorkerError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def emit(job_id, kind, **fields):
    print(json.dumps({'type': kind, 'jobId': job_id, **fields}, separators=(',', ':')), flush=True)


def dilate_texture(image, covered, padding):
    """Fill uncovered texels from the nearest covered texel within Euclidean padding.

    Process one row at a time after requesting only the nearest-index field. This
    avoids retaining SciPy's full float64 distance image and full-size dilation mask.
    """
    if padding <= 0 or not np.any(covered):
        return False
    nearest = distance_transform_edt(~covered, return_distances=False, return_indices=True)
    width = covered.shape[1]
    columns = np.arange(width, dtype=np.int32)
    padding_squared = int(padding) * int(padding)
    has_transparency = False
    for row in range(covered.shape[0]):
        source_y = nearest[0, row]
        source_x = nearest[1, row]
        dy = source_y - row
        dx = source_x - columns
        dilated = (~covered[row]) & ((dy * dy + dx * dx) <= padding_squared)
        if np.any(dilated):
            image[row, dilated] = image[source_y[dilated], source_x[dilated]]
            if image.ndim == 3 and image.shape[2] >= 4 and np.any(image[row, dilated, 3] < 255):
                has_transparency = True
    return has_transparency


class PeakWorkingSet:
    def __init__(self):
        self.peak = 0
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self._sample, daemon=True)

    def _sample(self):
        if os.name != 'nt':
            return
        class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
            _fields_ = [('cb', ctypes.c_ulong), ('PageFaultCount', ctypes.c_ulong), ('PeakWorkingSetSize', ctypes.c_size_t), ('WorkingSetSize', ctypes.c_size_t), ('QuotaPeakPagedPoolUsage', ctypes.c_size_t), ('QuotaPagedPoolUsage', ctypes.c_size_t), ('QuotaPeakNonPagedPoolUsage', ctypes.c_size_t), ('QuotaNonPagedPoolUsage', ctypes.c_size_t), ('PagefileUsage', ctypes.c_size_t), ('PeakPagefileUsage', ctypes.c_size_t)]
        counters = PROCESS_MEMORY_COUNTERS()
        counters.cb = ctypes.sizeof(counters)
        psapi = ctypes.WinDLL('Psapi.dll')
        kernel32 = ctypes.WinDLL('Kernel32.dll')
        kernel32.GetCurrentProcess.restype = ctypes.c_void_p
        psapi.GetProcessMemoryInfo.argtypes = [ctypes.c_void_p, ctypes.POINTER(PROCESS_MEMORY_COUNTERS), ctypes.c_ulong]
        psapi.GetProcessMemoryInfo.restype = ctypes.c_int
        while True:
            if psapi.GetProcessMemoryInfo(kernel32.GetCurrentProcess(), ctypes.byref(counters), counters.cb):
                self.peak = max(self.peak, int(counters.WorkingSetSize))
            if self.stop.wait(0.1):
                break

    def start(self):
        self.thread.start()

    def close(self):
        self.stop.set()
        self.thread.join(timeout=1)


def parse_glb(data):
    if len(data) < 20 or data[:4] != b'glTF':
        raise WorkerError('INVALID_GLB', 'Girdi dosyası geçerli bir GLB değil.')
    magic, version, declared = struct.unpack_from('<4sII', data, 0)
    if magic != b'glTF' or version != 2 or declared != len(data):
        raise WorkerError('INVALID_GLB', 'GLB başlığı veya dosya uzunluğu geçersiz.')
    chunks, offset = [], 12
    while offset < len(data):
        if offset + 8 > len(data):
            raise WorkerError('INVALID_GLB', 'GLB chunk başlığı eksik.')
        length, kind = struct.unpack_from('<II', data, offset)
        offset += 8
        if length > len(data) - offset:
            raise WorkerError('INVALID_GLB', 'GLB chunk sınırı dosya boyutunu aşıyor.')
        chunks.append([kind, bytearray(data[offset:offset + length])])
        offset += length
    json_chunks = [chunk for chunk in chunks if chunk[0] == 0x4E4F534A]
    bin_chunks = [chunk for chunk in chunks if chunk[0] == 0x004E4942]
    if len(json_chunks) != 1 or len(bin_chunks) > 1:
        raise WorkerError('INVALID_GLB', 'GLB JSON/BIN chunk yapısı desteklenmiyor.')
    try:
        document = json.loads(bytes(json_chunks[0][1]).decode('utf-8').rstrip(' \t\r\n\0'))
    except Exception as error:
        raise WorkerError('INVALID_GLB', 'GLB JSON chunk okunamadı.') from error
    binary = bin_chunks[0][1] if bin_chunks else bytearray()
    buffers = document.get('buffers', [])
    if buffers and (len(buffers) != 1 or buffers[0].get('uri') is not None or buffers[0].get('byteLength', 0) > len(binary)):
        raise WorkerError('UNSUPPORTED_GLB', 'Harici veya birden fazla GLB buffer desteklenmiyor.')
    return document, binary, chunks, json_chunks[0]


def read_accessor(document, binary, accessor_index):
    accessors = document.get('accessors', [])
    views = document.get('bufferViews', [])
    if not isinstance(accessor_index, int) or accessor_index < 0 or accessor_index >= len(accessors):
        raise WorkerError('INVALID_ACCESSOR', 'Mesh accessor referansı geçersiz.')
    accessor = accessors[accessor_index]
    if accessor.get('sparse') is not None:
        raise WorkerError('UNSUPPORTED_ACCESSOR', 'Sparse accessor içeren mesh bu aşamada desteklenmiyor.')
    component = COMPONENTS.get(accessor.get('componentType'))
    width = TYPE_WIDTH.get(accessor.get('type'))
    count = accessor.get('count')
    view_index = accessor.get('bufferView')
    if not component or not width or not isinstance(count, int) or count < 0 or not isinstance(view_index, int) or view_index < 0 or view_index >= len(views):
        raise WorkerError('INVALID_ACCESSOR', 'Mesh accessor tanımı eksik veya geçersiz.')
    view = views[view_index]
    if view.get('buffer', 0) != 0:
        raise WorkerError('UNSUPPORTED_GLB', 'GLB dışı buffer referansı desteklenmiyor.')
    scalar, component_size = component
    element_bytes = width * component_size
    stride = view.get('byteStride', element_bytes)
    start = view.get('byteOffset', 0) + accessor.get('byteOffset', 0)
    if not isinstance(stride, int) or stride < element_bytes or start < 0:
        raise WorkerError('INVALID_ACCESSOR', 'Accessor byte aralığı geçersiz.')
    end = start if count == 0 else start + (count - 1) * stride + element_bytes
    if end > len(binary) or end > view.get('byteOffset', 0) + view.get('byteLength', 0):
        raise WorkerError('INVALID_ACCESSOR', 'Accessor bufferView sınırını aşıyor.')
    dtype = np.dtype(scalar)
    if stride == element_bytes:
        values = np.frombuffer(binary, dtype=dtype, count=count * width, offset=start).reshape((count, width)).copy()
    else:
        values = np.vstack([np.frombuffer(binary, dtype=dtype, count=width, offset=start + index * stride) for index in range(count)])
    return values, accessor, scalar


def append_accessor(document, binary, array, component_type, value_type, normalized=False, bounds=False):
    array = np.ascontiguousarray(array)
    while len(binary) % 4:
        binary.append(0)
    byte_offset = len(binary)
    payload = array.tobytes(order='C')
    binary.extend(payload)
    view_index = len(document.setdefault('bufferViews', []))
    document['bufferViews'].append({'buffer': 0, 'byteOffset': byte_offset, 'byteLength': len(payload), 'target': 34962 if value_type != 'SCALAR' else 34963})
    accessor = {'bufferView': view_index, 'componentType': component_type, 'count': int(array.shape[0]), 'type': value_type}
    if normalized:
        accessor['normalized'] = True
    if bounds and len(array):
        accessor['min'] = [float(value) for value in array.min(axis=0)]
        accessor['max'] = [float(value) for value in array.max(axis=0)]
    index = len(document.setdefault('accessors', []))
    document['accessors'].append(accessor)
    return index


def primitive_entries(document, binary):
    entries = []
    for mesh_index, mesh in enumerate(document.get('meshes', [])):
        for primitive_index, primitive in enumerate(mesh.get('primitives', [])):
            if primitive.get('mode', 4) != 4:
                continue
            attributes = primitive.get('attributes')
            if not isinstance(attributes, dict) or 'POSITION' not in attributes:
                raise WorkerError('INVALID_GEOMETRY', 'Üçgen primitive için POSITION attribute bulunamadı.')
            positions, _, _ = read_accessor(document, binary, attributes['POSITION'])
            if positions.shape[1] != 3 or positions.dtype.kind != 'f' or not np.isfinite(positions).all():
                raise WorkerError('INVALID_GEOMETRY', 'Vertex konumları geçersiz veya sonlu değil.')
            if 'indices' in primitive:
                raw_indices, index_accessor, index_scalar = read_accessor(document, binary, primitive['indices'])
                if index_accessor.get('type') != 'SCALAR' or index_accessor.get('normalized'):
                    raise WorkerError('INVALID_GEOMETRY', 'Triangle index accessor geçersiz.')
                faces = raw_indices.reshape(-1)
            else:
                index_accessor, index_scalar = None, None
                faces = np.arange(len(positions), dtype=np.uint32)
            if len(faces) < 3 or len(faces) % 3 or int(faces.max()) >= len(positions):
                raise WorkerError('INVALID_GEOMETRY', 'Üçgen indeksleri boş veya vertex sınırlarının dışında.')
            faces = faces.astype(np.uint32, copy=False).reshape((-1, 3))
            if not np.isfinite(positions).all():
                raise WorkerError('INVALID_GEOMETRY', 'Geometri sonlu olmayan değer içeriyor.')
            uv_index = attributes.get('TEXCOORD_0')
            uv = None
            if uv_index is not None:
                uv, _, _ = read_accessor(document, binary, uv_index)
                if uv.shape != (len(positions), 2) or uv.dtype.kind != 'f' or not np.isfinite(uv).all():
                    uv = None
            entries.append({'meshIndex': mesh_index, 'primitiveIndex': primitive_index, 'primitive': primitive, 'positions': positions.astype(np.float32, copy=False), 'faces': faces, 'uv': uv})
    if not entries:
        raise WorkerError('EMPTY_GEOMETRY', 'GLB içinde işlenebilir üçgen mesh bulunamadı.')
    return entries


def draw_uv_preview(entries, path, resolution):
    image = Image.new('RGB', (resolution, resolution), (24, 28, 38))
    draw = ImageDraw.Draw(image)
    total_faces = 0
    for entry in entries:
        uv = entry['resultUv']
        faces = entry['resultFaces']
        for face in faces:
            coords = []
            for vertex in face:
                point = uv[int(vertex)]
                if not np.isfinite(point).all():
                    coords = []
                    break
                wrapped = np.mod(point, 1.0)
                coords.append((int(round(wrapped[0] * (resolution - 1))), int(round((1 - wrapped[1]) * (resolution - 1)))))
            if len(coords) == 3:
                draw.line(coords + [coords[0]], fill=(104, 190, 244), width=1)
            total_faces += 1
    image.save(path, format='PNG', optimize=True)
    if total_faces == 0:
        raise WorkerError('INVALID_UV', 'UV atlas önizlemesi için geçerli üçgen UV bulunamadı.')


def run(input_path, output_path, preview_path, job_id, resolution=1024):
    started = time.perf_counter()
    sampler = PeakWorkingSet()
    sampler.start()
    try:
        source = Path(input_path).read_bytes()
        document, binary, chunks, json_chunk = parse_glb(source)
        entries = primitive_entries(document, binary)
        total_vertices = sum(len(item['positions']) for item in entries)
        total_faces = sum(len(item['faces']) for item in entries)
        preserve = all(item['uv'] is not None for item in entries)
        if preserve:
            for item in entries:
                item['resultUv'] = item['uv']
                item['resultFaces'] = item['faces']
            output_bytes = source
            padding = 0
            utilization = None
            charts = None
            emit(job_id, 'progress', progress=25, message='Mevcut geçerli UV0 korunuyor')
        else:
            emit(job_id, 'progress', progress=10, message='GLB mesh ve vertex attribute’ları inceleniyor')
            atlas = xatlas.Atlas()
            for item in entries:
                atlas.add_mesh(np.asarray(item['positions'], dtype=np.float32), np.asarray(item['faces'], dtype=np.uint32))
            padding = max(2, int(math.ceil(resolution * 0.005)))
            pack = xatlas.PackOptions()
            pack.resolution = resolution
            pack.padding = padding
            pack.create_image = False
            pack.rotate_charts = True
            pack.rotate_charts_to_axis = True
            emit(job_id, 'progress', progress=30, message='UV adaları hesaplanıp ortak atlas üzerinde paketleniyor')
            atlas.generate(pack_options=pack)
            if len(atlas) != len(entries) or atlas.width <= 0 or atlas.height <= 0:
                raise WorkerError('UV_ATLAS_FAILED', 'xatlas geçerli bir atlas üretemedi.')
            for i, item in enumerate(entries):
                vmapping, indices, uvs = atlas[i]
                vmapping = np.asarray(vmapping, dtype=np.uint32)
                indices = np.asarray(indices, dtype=np.uint32).reshape((-1, 3))
                uvs = np.asarray(uvs, dtype=np.float32)
                if len(vmapping) != len(uvs) or (len(vmapping) and int(vmapping.max()) >= len(item['positions'])) or not np.isfinite(uvs).all() or uvs.min() < -1e-6 or uvs.max() > 1.000001 or len(indices) == 0:
                    raise WorkerError('INVALID_UV', 'xatlas UV koordinatları veya vertex eşlemesi geçersiz.')
                item.update({'vmapping': vmapping, 'resultFaces': indices, 'resultUv': np.clip(uvs, 0.0, 1.0)})
                primitive = item['primitive']
                new_attributes = {}
                for semantic, accessor_index in primitive['attributes'].items():
                    values, accessor, scalar = read_accessor(document, binary, accessor_index)
                    if len(values) != len(item['positions']):
                        raise WorkerError('INVALID_GEOMETRY', f'{semantic} vertex sayısı POSITION ile eşleşmiyor.')
                    mapped = values[vmapping]
                    new_attributes[semantic] = append_accessor(document, binary, mapped, accessor['componentType'], accessor['type'], accessor.get('normalized', False), semantic == 'POSITION')
                primitive['attributes'] = new_attributes
                primitive['attributes']['TEXCOORD_0'] = append_accessor(document, binary, item['resultUv'], 5126, 'VEC2', bounds=True)
                primitive['indices'] = append_accessor(document, binary, indices.reshape(-1).astype(np.uint32), 5125, 'SCALAR')
                for target in primitive.get('targets', []):
                    for semantic, accessor_index in list(target.items()):
                        values, accessor, _ = read_accessor(document, binary, accessor_index)
                        if len(values) != len(item['positions']):
                            raise WorkerError('INVALID_GEOMETRY', f'Morph target {semantic} vertex sayısı eşleşmiyor.')
                        target[semantic] = append_accessor(document, binary, values[vmapping], accessor['componentType'], accessor['type'], accessor.get('normalized', False), False)
                emit(job_id, 'progress', progress=35 + int(45 * (i + 1) / len(entries)), message=f'UV vertex eşlemesi tamamlandı ({i + 1}/{len(entries)})')
            document['buffers'][0]['byteLength'] = len(binary)
            for chunk in chunks:
                if chunk[0] == 0x004E4942:
                    chunk[1] = binary
            encoded = json.dumps(document, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
            while len(encoded) % 4:
                encoded += b' '
            json_chunk[1] = bytearray(encoded)
            output_bytes = build_glb(chunks)
            utilization = float(atlas.utilization)
            charts = sum(int(atlas.get_mesh_chart_count(i)) for i in range(len(entries)))
            if not math.isfinite(utilization) or utilization <= 0 or utilization > 1 or charts < 1:
                raise WorkerError('UV_ATLAS_FAILED', 'UV ada yerleşimi veya atlas doluluk değeri geçersiz.')
        for item in entries:
            uv = item['resultUv']
            if uv.dtype.kind != 'f' or not np.isfinite(uv).all():
                raise WorkerError('INVALID_UV', 'Son UV koordinatları sonlu değil.')
        within_bounds = all(item['resultUv'].min() >= -1e-6 and item['resultUv'].max() <= 1.000001 for item in entries)
        Path(output_path).write_bytes(output_bytes)
        draw_uv_preview(entries, preview_path, min(resolution, 1024))
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        sampler.close()
        result = {'glbPath': str(output_path), 'texturePath': str(preview_path), 'generatedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'uv': {'resolution': resolution, 'paddingPixels': padding, 'meshCount': len(entries), 'inputVertexCount': total_vertices, 'inputFaceCount': total_faces, 'outputVertexCount': sum(len(item['resultUv']) for item in entries), 'outputFaceCount': sum(len(item['resultFaces']) for item in entries), 'preservedExisting': preserve, 'withinBounds': within_bounds, 'chartCount': charts, 'atlasUtilization': utilization, 'elapsedMs': elapsed_ms, 'peakWorkingSetBytes': sampler.peak}}
        emit(job_id, 'completed', result=result)
    except WorkerError as error:
        Path(output_path).unlink(missing_ok=True)
        Path(preview_path).unlink(missing_ok=True)
        emit(job_id, 'failed', error={'code': error.code, 'message': str(error)[:240]})
        raise
    except Exception as error:
        Path(output_path).unlink(missing_ok=True)
        Path(preview_path).unlink(missing_ok=True)
        emit(job_id, 'failed', error={'code': 'UV_WORKER_FAILED', 'message': ('UV worker işlemi başarısız: ' + str(error))[:240]})
        raise
    finally:
        sampler.close()


def build_glb(chunks):
    output = bytearray(b'glTF' + struct.pack('<II', 2, 0))
    for kind, payload in chunks:
        while len(payload) % 4:
            payload.append(0 if kind == 0x004E4942 else 0x20)
        output.extend(struct.pack('<II', len(payload), kind))
        output.extend(payload)
    struct.pack_into('<I', output, 8, len(output))
    return bytes(output)


def self_test():
    import tempfile
    import trimesh
    test_root = Path(__file__).resolve().parent.parent / 'runtime' / 'uv'
    test_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='mesh-ai-uv-', dir=test_root) as directory:
        source = Path(directory) / 'fixture.glb'
        first = trimesh.creation.box()
        first.visual = trimesh.visual.ColorVisuals(mesh=first, vertex_colors=np.tile(np.array([[12, 80, 180, 255]], dtype=np.uint8), (len(first.vertices), 1)))
        second = trimesh.creation.icosphere(subdivisions=1)
        second.visual = trimesh.visual.texture.TextureVisuals(material=trimesh.visual.material.PBRMaterial(name='UV fixture clay', baseColorFactor=[180, 120, 70, 255], roughnessFactor=0.73, metallicFactor=0.18))
        scene = trimesh.Scene()
        scene.add_geometry(first, geom_name='box', node_name='box-node', transform=trimesh.transformations.translation_matrix([2, 0, 0]))
        scene.add_geometry(second, geom_name='sphere', node_name='sphere-node', transform=trimesh.transformations.translation_matrix([-2, 0, 0]))
        source.write_bytes(trimesh.exchange.gltf.export_glb(scene))
        outcomes = []
        for resolution in (512, 1024, 2048):
            output = Path(directory) / f'unwrapped-{resolution}.glb'
            preview = Path(directory) / f'uv-{resolution}.png'
            run(source, output, preview, str(uuid.uuid4()), resolution)
            result_data, result_binary, _chunks, _json = parse_glb(output.read_bytes())
            entries = primitive_entries(result_data, result_binary)
            assert Path(preview).stat().st_size > 100
            assert len(result_data['meshes']) == 2
            assert all(item['uv'] is not None and np.isfinite(item['uv']).all() and item['uv'].min() >= -1e-6 and item['uv'].max() <= 1.000001 for item in entries)
            assert all(item['primitive']['attributes'].get('COLOR_0') is not None for item in entries if item['meshIndex'] == 0)
            assert all(np.array_equal(read_accessor(result_data, result_binary, item['primitive']['attributes']['COLOR_0'])[0], np.full((len(item['positions']), 4), [12, 80, 180, 255], dtype=np.uint8)) for item in entries if item['meshIndex'] == 0)
            loaded = trimesh.load(output, file_type='glb', force='scene', process=False)
            assert len(loaded.geometry) == 2
            assert all(np.asarray(geometry.faces).shape[1] == 3 for geometry in loaded.geometry.values())
            original_doc, _original_bin, _chunks, _json = parse_glb(source.read_bytes())
            assert result_data.get('nodes') == original_doc.get('nodes')
            assert result_data.get('materials') == original_doc.get('materials')
            assert result_data.get('materials') and result_data['materials'][0]['name'] == 'UV fixture clay'
            assert sum(len(item['faces']) for item in entries) == sum(len(item['faces']) for item in primitive_entries(original_doc, parse_glb(source.read_bytes())[1]))
            outcomes.append({'resolution': resolution, 'padding': max(2, int(math.ceil(resolution * 0.005))), 'vertices': sum(len(item['positions']) for item in entries), 'faces': sum(len(item['faces']) for item in entries)})
        preserved = Path(directory) / 'preserved.glb'
        preserved_preview = Path(directory) / 'preserved.png'
        run(Path(directory) / 'unwrapped-1024.glb', preserved, preserved_preview, str(uuid.uuid4()), 1024)
        assert preserved.read_bytes() == Path(directory, 'unwrapped-1024.glb').read_bytes()
        preserve_doc, preserve_bin, _, _ = parse_glb(preserved.read_bytes())
        assert all(item['uv'] is not None for item in primitive_entries(preserve_doc, preserve_bin))
        unsupported = Path(directory) / 'unsupported.glb'
        unsupported_data, unsupported_binary, unsupported_chunks, unsupported_json = parse_glb(source.read_bytes())
        for mesh in unsupported_data['meshes']:
            for primitive in mesh['primitives']:
                primitive['mode'] = 1
        unsupported_json[1] = bytearray(json.dumps(unsupported_data, separators=(',', ':')).encode('utf-8'))
        unsupported.write_bytes(build_glb(unsupported_chunks))
        try:
            run(unsupported, Path(directory) / 'bad.glb', Path(directory) / 'bad.png', str(uuid.uuid4()), 512)
            raise AssertionError('empty geometry must be rejected')
        except WorkerError as error:
            assert error.code == 'EMPTY_GEOMETRY'
            assert not Path(directory, 'bad.glb').exists() and not Path(directory, 'bad.png').exists()
        print(json.dumps({'result': 'PASS', 'resolutions': outcomes, 'existingUv': 'preserved byte-for-byte', 'attributes': 'COLOR_0, nodes, materials preserved', 'meshCount': 2}, separators=(',', ':')))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('input', nargs='?')
    parser.add_argument('output', nargs='?')
    parser.add_argument('preview', nargs='?')
    parser.add_argument('--job-id', default='')
    parser.add_argument('--resolution', type=int, default=1024, choices=[512, 1024, 2048])
    parser.add_argument('--self-test', action='store_true')
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return 0
    if not args.input or not args.output or not args.preview or not re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}', args.job_id, re.I):
        parser.error('input, output, preview ve geçerli --job-id gereklidir')
    try:
        run(args.input, args.output, args.preview, args.job_id, args.resolution)
        return 0
    except Exception:
        return 1


if __name__ == '__main__':
    sys.exit(main())
