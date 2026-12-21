import argparse
import importlib.machinery
import importlib.util
import io
import json
import math
import re
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image


def load_bake_worker():
    script = Path(__file__).with_name('texture-bake-worker.py')
    loader = importlib.machinery.SourceFileLoader('mesh_ai_texture_bake', str(script))
    spec = importlib.util.spec_from_loader(loader.name, loader)
    module = importlib.util.module_from_spec(spec)
    sys.modules[loader.name] = module
    loader.exec_module(module)
    return module


bake = load_bake_worker()
uv_worker = bake.uv_worker
WorkerError = bake.WorkerError


def emit(job_id, kind, **fields):
    print(json.dumps({'type': kind, 'jobId': job_id, **fields}, separators=(',', ':')), flush=True)


def normal_attribute(document, binary, entry):
    accessor_index = entry['primitive'].get('attributes', {}).get('NORMAL')
    if accessor_index is None:
        raise WorkerError('NORMALS_MISSING', 'Bu mesh üzerinde NORMAL vertex verisi bulunamadı; normal haritası üretilemedi.')
    values, _, _ = uv_worker.read_accessor(document, binary, accessor_index)
    normals = values.astype(np.float32)
    if normals.shape != (len(entry['positions']), 3) or not np.isfinite(normals).all():
        raise WorkerError('NORMALS_INVALID', 'NORMAL vertex verisi geçersiz veya POSITION ile eşleşmiyor.')
    lengths = np.linalg.norm(normals, axis=1)
    if np.any(lengths < 1e-8):
        raise WorkerError('NORMALS_INVALID', 'NORMAL vertex verisinde sıfır yön vektörü bulundu.')
    return normals / lengths[:, None]


def tangent_frame(positions, uv):
    edge1, edge2 = positions[1] - positions[0], positions[2] - positions[0]
    duv1, duv2 = uv[1] - uv[0], uv[2] - uv[0]
    determinant = float(duv1[0] * duv2[1] - duv1[1] * duv2[0])
    if not math.isfinite(determinant) or abs(determinant) < 1e-10:
        raise WorkerError('NORMAL_TANGENT_UNDEFINED', 'UV alanı dejenere; tangent-space normal yönü güvenilir hesaplanamadı.')
    tangent = (edge1 * duv2[1] - edge2 * duv1[1]) / determinant
    bitangent = (edge2 * duv1[0] - edge1 * duv2[0]) / determinant
    if not np.isfinite(tangent).all() or not np.isfinite(bitangent).all() or np.linalg.norm(tangent) < 1e-10:
        raise WorkerError('NORMAL_TANGENT_UNDEFINED', 'Geometri ve UV verisinden geçerli tangent basis hesaplanamadı.')
    return tangent.astype(np.float32), bitangent.astype(np.float32)


def load_overrides(path, material_ids):
    if not path:
        return {}
    bake.read_overrides(path, material_ids)
    payload = json.loads(Path(path).read_text(encoding='utf-8'))
    by_id = {item['materialId']: item for item in payload}
    output = {}
    for gltf_index, material_id in material_ids.items():
        item = by_id.get(material_id)
        if item:
            for field in ('roughness', 'metalness'):
                val = item.get(field)
                if not isinstance(val, (int, float)) or not math.isfinite(val) or val < 0 or val > 1:
                    raise WorkerError('INVALID_MATERIAL_OVERRIDES', 'Roughness/Metalness değeri geçersiz.')
            output[gltf_index] = {'roughness': float(item['roughness']), 'metalness': float(item['metalness'])}
    return output


def rasterize(document, binary, entries, materials, overrides, resolution, padding, job_id):
    pixels = np.zeros((resolution, resolution, 4), dtype=np.uint8)
    pixels[..., 0] = 0
    pixels[..., 1] = 255
    pixels[..., 2] = 0
    pixels[..., 3] = 255
    covered = np.zeros((resolution, resolution), dtype=bool)
    owners = np.full((resolution, resolution), -2, dtype=np.int32)
    material_ids = bake.material_order(document)
    override_by_index = {index: overrides.get(index) for index in range(-1, len(materials))}
    used_materials, face_count, processed = set(), sum(len(e['faces']) for e in entries), 0
    normal_pixels = np.zeros_like(pixels)
    normal_pixels[..., 0] = 128; normal_pixels[..., 1] = 128; normal_pixels[..., 2] = 255; normal_pixels[..., 3] = 255
    normal_covered = np.zeros((resolution, resolution), dtype=bool)
    for entry in entries:
        primitive = entry['primitive']
        material_index = primitive.get('material', -1)
        if material_index != -1 and (not isinstance(material_index, int) or material_index < 0 or material_index >= len(materials)):
            raise WorkerError('INVALID_MATERIAL', 'Primitive material indeksi geçersiz.')
        material = materials[material_index] if material_index >= 0 else {}
        pbr = material.get('pbrMetallicRoughness', {})
        if pbr.get('metallicRoughnessTexture') is not None or material.get('normalTexture') is not None:
            raise WorkerError('EXISTING_PBR_TEXTURE_UNSUPPORTED', 'Mevcut Metallic-Roughness veya Normal texture bulundu; bu sürüm bunları ezmeden birleştiremiyor.')
        if pbr.get('extensions') or material.get('extensions'):
            raise WorkerError('PBR_EXTENSION_UNSUPPORTED', 'Materyal extension değerleri güvenli biçimde birleştirilemiyor.')
        roughness = override_by_index[material_index]['roughness'] if override_by_index.get(material_index) else float(pbr.get('roughnessFactor', 1.0))
        metalness = override_by_index[material_index]['metalness'] if override_by_index.get(material_index) else float(pbr.get('metallicFactor', 1.0))
        if not math.isfinite(roughness) or not math.isfinite(metalness) or min(roughness, metalness) < 0 or max(roughness, metalness) > 1:
            raise WorkerError('MATERIAL_FACTOR_INVALID', 'Roughness veya Metallic factor 0–1 aralığında değil.')
        uv = np.asarray(entry['uv'], dtype=np.float32)
        if uv.shape != (len(entry['positions']), 2) or not np.isfinite(uv).all() or uv.min() < -1e-6 or uv.max() > 1.000001:
            raise WorkerError('INVALID_UV', 'PBR bake için UV0 eksik, geçersiz veya atlas sınırı dışında.')
        normals = normal_attribute(document, binary, entry)
        used_materials.add(material_index)
        for face in entry['faces']:
            face_uv, face_pos, face_n = uv[face], entry['positions'][face], normals[face]
            tan, bitan = tangent_frame(face_pos, face_uv)
            screen = np.column_stack((face_uv[:, 0] * resolution, (1.0 - face_uv[:, 1]) * resolution))
            xmin, xmax = max(0, int(math.floor(screen[:, 0].min()))), min(resolution - 1, int(math.ceil(screen[:, 0].max())))
            ymin, ymax = max(0, int(math.floor(screen[:, 1].min()))), min(resolution - 1, int(math.ceil(screen[:, 1].max())))
            denominator = ((screen[1, 1] - screen[2, 1]) * (screen[0, 0] - screen[2, 0]) + (screen[2, 0] - screen[1, 0]) * (screen[0, 1] - screen[2, 1]))
            if not math.isfinite(denominator) or abs(denominator) < 1e-12:
                raise WorkerError('NORMAL_TANGENT_UNDEFINED', 'UV üçgeni piksel alanında dejenere.')
            gx, gy = np.meshgrid(np.arange(xmin, xmax + 1, dtype=np.float32) + .5, np.arange(ymin, ymax + 1, dtype=np.float32) + .5)
            w0 = ((screen[1,1]-screen[2,1])*(gx-screen[2,0])+(screen[2,0]-screen[1,0])*(gy-screen[2,1]))/denominator
            w1 = ((screen[2,1]-screen[0,1])*(gx-screen[2,0])+(screen[0,0]-screen[2,0])*(gy-screen[2,1]))/denominator
            w2 = 1.0-w0-w1
            valid = (w0 >= -1e-5) & (w1 >= -1e-5) & (w2 >= -1e-5)
            if np.any(valid):
                ys, xs = np.nonzero(valid); px, py = xs+xmin, ys+ymin
                weights = np.column_stack((w0[valid], w1[valid], w2[valid])).astype(np.float32)
                prior = covered[py, px]
                if np.any(prior & (owners[py, px] != material_index)):
                    raise WorkerError('UV_MATERIAL_OVERLAP', 'Farklı materyaller UV atlasında aynı texel alanını kullanıyor.')
                pixels[py, px, 1] = np.uint8(round(roughness * 255))
                pixels[py, px, 2] = np.uint8(round(metalness * 255))
                covered[py, px] = True; owners[py, px] = material_index
                n = weights @ face_n; n /= np.maximum(np.linalg.norm(n, axis=1)[:, None], 1e-8)
                t = np.broadcast_to(tan, n.shape).copy(); t -= n * np.sum(n*t, axis=1)[:, None]
                tlen = np.linalg.norm(t, axis=1)
                if np.any(tlen < 1e-8):
                    raise WorkerError('NORMAL_TANGENT_UNDEFINED', 'Interpolasyon sırasında tangent normal ile paralel oldu.')
                t /= tlen[:, None]
                b = np.cross(n, t)
                handedness = 1.0 if np.dot(np.cross(face_n.mean(axis=0), tan), bitan) >= 0 else -1.0
                b *= handedness
                tangent_normal = np.column_stack((np.sum(n*t, axis=1), np.sum(n*b, axis=1), np.sum(n*n, axis=1)))
                tangent_normal /= np.maximum(np.linalg.norm(tangent_normal, axis=1)[:, None], 1e-8)
                encoded = np.clip(np.round((tangent_normal * .5 + .5) * 255), 0, 255).astype(np.uint8)
                normal_pixels[py, px, :3] = encoded; normal_covered[py, px] = True
            processed += 1
            if processed % max(1, face_count // 20) == 0 or processed == face_count:
                emit(job_id, 'progress', progress=min(78, 15 + int(60 * processed / max(face_count, 1))), message=f'MR ve tangent-space normal atlasları işleniyor ({processed}/{face_count})')
    if not np.any(covered) or not np.any(normal_covered):
        raise WorkerError('EMPTY_PBR_BAKE', 'UV atlasına yazılabilecek PBR texeli bulunamadı.')
    emit(job_id, 'progress', progress=82, message=f'{padding} px padding/dilation uygulanıyor')
    for image, mask in ((pixels, covered), (normal_pixels, normal_covered)):
        uv_worker.dilate_texture(image, mask, padding)
    return pixels, normal_pixels, covered, len(used_materials), face_count, material_ids


def append_image(document, binary, raw, name):
    while len(binary) % 4: binary.append(0)
    offset = len(binary); binary.extend(raw)
    view_index = len(document.setdefault('bufferViews', []))
    document['bufferViews'].append({'buffer': 0, 'byteOffset': offset, 'byteLength': len(raw)})
    image_index = len(document.setdefault('images', []))
    document['images'].append({'name': name, 'bufferView': view_index, 'mimeType': 'image/png'})
    texture_index = len(document.setdefault('textures', []))
    document['textures'].append({'name': name, 'source': image_index})
    return texture_index


def run(input_path, output_path, mr_path, normal_path, job_id, resolution, padding, overrides_path):
    sampler = uv_worker.PeakWorkingSet(); sampler.start(); started = time.perf_counter()
    try:
        document, binary, chunks, json_chunk = uv_worker.parse_glb(Path(input_path).read_bytes())
        entries = uv_worker.primitive_entries(document, binary)
        materials = document.setdefault('materials', [])
        material_ids = bake.material_order(document)
        overrides = load_overrides(overrides_path, material_ids)
        emit(job_id, 'progress', progress=8, message='GLB, UV ve NORMAL girdileri doğrulanıyor')
        mr, normal, covered, mesh_count, faces, material_ids = rasterize(document, binary, entries, materials, overrides, resolution, padding, job_id)
        outputs = []
        for pixels, target in ((mr, mr_path), (normal, normal_path)):
            stream = io.BytesIO(); Image.fromarray(pixels, mode='RGBA').save(stream, format='PNG', optimize=True)
            raw = stream.getvalue(); Path(target).write_bytes(raw); outputs.append(raw)
        output_document = json.loads(json.dumps(document)); output_binary = bytearray(binary)
        mr_texture = append_image(output_document, output_binary, outputs[0], 'Mesh AI Metallic Roughness')
        normal_texture = append_image(output_document, output_binary, outputs[1], 'Mesh AI Tangent Normal')
        output_materials = output_document.setdefault('materials', [])
        used = set(entry['primitive'].get('material', -1) for entry in entries)
        for index in used:
            if index < 0:
                continue
            material = output_materials[index]
            pbr = material.setdefault('pbrMetallicRoughness', {})
            pbr['metallicFactor'] = 1.0; pbr['roughnessFactor'] = 1.0
            pbr['metallicRoughnessTexture'] = {'index': mr_texture, 'texCoord': 0}
            material['normalTexture'] = {'index': normal_texture, 'texCoord': 0, 'scale': 1.0}
        if -1 in used:
            output_materials.append({'name':'PBR Baked Default','pbrMetallicRoughness':{'metallicFactor':1.0,'roughnessFactor':1.0,'metallicRoughnessTexture':{'index':mr_texture,'texCoord':0}},'normalTexture':{'index':normal_texture,'texCoord':0,'scale':1.0}})
            default_index=len(output_materials)-1
            for mesh in output_document.get('meshes',[]):
                for primitive in mesh.get('primitives',[]):
                    if primitive.get('mode',4)==4 and 'material' not in primitive: primitive['material']=default_index
        output_document['buffers'][0]['byteLength'] = len(output_binary)
        for kind, payload in chunks:
            if kind == 0x004E4942: payload[:] = output_binary
        encoded=json.dumps(output_document,separators=(',',':'),ensure_ascii=False).encode('utf-8')
        while len(encoded)%4: encoded+=b' '
        json_chunk[1]=bytearray(encoded)
        Path(output_path).write_bytes(uv_worker.build_glb(chunks))
        sampler.close()
        result={'glbPath':str(output_path),'metallicRoughnessPath':str(mr_path),'normalPath':str(normal_path),'resolution':resolution,'paddingPixels':padding,'meshCount':mesh_count,'faceCount':faces,'coveredTexelCount':int(covered.sum()),'elapsedMs':int((time.perf_counter()-started)*1000),'peakWorkingSetBytes':sampler.peak}
        emit(job_id,'completed',result=result)
    except WorkerError as error:
        for target in (output_path,mr_path,normal_path): Path(target).unlink(missing_ok=True)
        emit(job_id,'failed',error={'code':error.code,'message':str(error)[:240]}); raise
    except Exception as error:
        for target in (output_path,mr_path,normal_path): Path(target).unlink(missing_ok=True)
        emit(job_id,'failed',error={'code':'PBR_BAKE_FAILED','message':('PBR bake başarısız: '+str(error))[:240]}); raise
    finally: sampler.close()


def main():
    parser=argparse.ArgumentParser(); parser.add_argument('input'); parser.add_argument('output'); parser.add_argument('metallic_roughness'); parser.add_argument('normal'); parser.add_argument('--job-id',required=True); parser.add_argument('--resolution',type=int,default=1024,choices=[512,1024,2048]); parser.add_argument('--padding',type=int,default=None); parser.add_argument('--overrides')
    args=parser.parse_args(); padding=args.padding if args.padding is not None else max(2,int(math.ceil(args.resolution*.005)))
    if padding<0 or padding>32: parser.error('padding 0 ile 32 piksel arasında olmalıdır')
    if not bake.re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}',args.job_id,re.I): parser.error('geçerli job-id gereklidir')
    try: run(args.input,args.output,args.metallic_roughness,args.normal,args.job_id,args.resolution,padding,args.overrides); return 0
    except Exception: return 1


if __name__=='__main__': sys.exit(main())
