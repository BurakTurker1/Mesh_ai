export type PrimitiveFixture = {
  positions: number[];
  indices?: number[];
  normals?: number[];
  uvs?: number[];
  material?: number;
  mode?: number;
  invalidIndexValue?: number;
};

export type GlbFixtureOptions = {
  primitives?: PrimitiveFixture[];
  texture?: 'embedded-png' | 'external' | 'missing-reference';
  materialOnly?: boolean;
  materialExtension?: Record<string, unknown>;
  textureExtension?: Record<string, unknown>;
  duplicateRootReference?: boolean;
};

type AccessorSpec = { bufferView: number; componentType: number; count: number; type: string; normalized?: boolean };

export function buildGlb(options: GlbFixtureOptions = {}): Buffer {
  const primitives = options.primitives ?? [];
  const binaryParts: Buffer[] = [];
  const bufferViews: Array<Record<string, unknown>> = [];
  const accessors: AccessorSpec[] = [];
  let binaryLength = 0;
  const addView = (bytes: Buffer, target?: number, mimeType?: string): number => {
    const padding = (4 - binaryLength % 4) % 4;
    if (padding) { const pad = Buffer.alloc(padding); binaryParts.push(pad); binaryLength += padding; }
    const index = bufferViews.length;
    const record: Record<string, unknown> = { buffer: 0, byteOffset: binaryLength, byteLength: bytes.length };
    if (target !== undefined) record.target = target;
    if (mimeType) record.mimeType = mimeType;
    bufferViews.push(record); binaryParts.push(bytes); binaryLength += bytes.length;
    return index;
  };
  const addFloats = (values: number[], type: string, target?: number, includeBounds = false): number => {
    const bytes = Buffer.alloc(values.length * 4);
    values.forEach((value, index) => bytes.writeFloatLE(value, index * 4));
    const bufferView = addView(bytes, target); const count = values.length / (type === 'VEC3' ? 3 : type === 'VEC2' ? 2 : 1);
    const accessor: AccessorSpec & { min?: number[]; max?: number[] } = { bufferView, componentType: 5126, count, type };
    if (includeBounds && count > 0 && values.every(Number.isFinite)) {
      const mins = [Infinity, Infinity, Infinity]; const maxs = [-Infinity, -Infinity, -Infinity];
      for (let index = 0; index < values.length; index += 1) { const axis = index % 3; mins[axis] = Math.min(mins[axis], values[index]); maxs[axis] = Math.max(maxs[axis], values[index]); }
      accessor.min = mins; accessor.max = maxs;
    }
    accessors.push(accessor);
    return accessors.length - 1;
  };
  const meshPrimitives: Array<Record<string, unknown>> = [];
  for (const primitive of primitives) {
    const attributes: Record<string, number> = { POSITION: addFloats(primitive.positions, 'VEC3', 34962, true) };
    if (primitive.normals) attributes.NORMAL = addFloats(primitive.normals, 'VEC3', 34962);
    if (primitive.uvs) attributes.TEXCOORD_0 = addFloats(primitive.uvs, 'VEC2', 34962);
    const entry: Record<string, unknown> = { attributes, mode: primitive.mode ?? 4 };
    if (primitive.indices) {
      let max = 0; for (const index of primitive.indices) if (index > max) max = index;
      const use32 = max > 65535;
      const indexBytes = Buffer.alloc(primitive.indices.length * (use32 ? 4 : 2));
      primitive.indices.forEach((value, index) => use32 ? indexBytes.writeUInt32LE(value, index * 4) : indexBytes.writeUInt16LE(value, index * 2));
      const bufferView = addView(indexBytes, 34963);
      accessors.push({ bufferView, componentType: use32 ? 5125 : 5123, count: primitive.indices.length, type: 'SCALAR' });
      entry.indices = accessors.length - 1;
    }
    if (primitive.material !== undefined) entry.material = primitive.material;
    meshPrimitives.push(entry);
  }

  let images: Array<Record<string, unknown>> = [];
  let textures: Array<Record<string, unknown>> = [];
  const materials: Array<Record<string, unknown>> = [];
  if (options.texture || options.materialOnly || options.materialExtension) {
    const material: Record<string, unknown> = { pbrMetallicRoughness: { baseColorFactor: [0.8, 0.7, 0.6, 1], ...(options.texture ? { baseColorTexture: { index: 0 } } : {}) } };
    if (options.materialExtension) material.extensions = options.materialExtension;
    materials.push(material);
    if (options.texture === 'embedded-png') {
      const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
      const bufferView = addView(pngHeader, undefined, 'image/png');
      images = [{ bufferView, mimeType: 'image/png' }]; textures = [{ source: 0, ...(options.textureExtension ? { extensions: options.textureExtension } : {}) }];
    } else if (options.texture === 'external') {
      images = [{ uri: 'textures/missing.png' }]; textures = [{ source: 0, ...(options.textureExtension ? { extensions: options.textureExtension } : {}) }];
    } else if (options.texture === 'missing-reference') {
      images = [{ bufferView: 99, mimeType: 'image/png' }]; textures = [{ source: 0, ...(options.textureExtension ? { extensions: options.textureExtension } : {}) }];
    }
  }
  const meshIndex = meshPrimitives.length ? 0 : undefined;
  const nodes = meshIndex === undefined ? [] : [{ mesh: meshIndex }];
  const json: Record<string, unknown> = {
    asset: { version: '2.0', generator: 'Mesh AI deterministic test fixture' },
    scene: 0, scenes: [{ nodes: nodes.length ? options.duplicateRootReference ? [0, 0] : [0] : [] }], nodes,
    meshes: meshIndex === undefined ? [] : [{ primitives: meshPrimitives }],
    buffers: binaryLength ? [{ byteLength: binaryLength }] : [],
    bufferViews, accessors,
  };
  if (materials.length) json.materials = materials;
  if (textures.length) json.textures = textures;
  if (images.length) json.images = images;
  const binary = Buffer.concat(binaryParts);
  const jsonBytes = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonLength = Math.ceil(jsonBytes.length / 4) * 4;
  const binLength = Math.ceil(binary.length / 4) * 4;
  const total = 12 + 8 + jsonLength + (binLength ? 8 + binLength : 0);
  const result = Buffer.alloc(total);
  result.write('glTF', 0, 'ascii'); result.writeUInt32LE(2, 4); result.writeUInt32LE(total, 8);
  result.writeUInt32LE(jsonLength, 12); result.writeUInt32LE(0x4e4f534a, 16); jsonBytes.copy(result, 20); result.fill(0x20, 20 + jsonBytes.length, 20 + jsonLength);
  if (binLength) {
    const binStart = 20 + jsonLength;
    result.writeUInt32LE(binLength, binStart); result.writeUInt32LE(0x004e4942, binStart + 4); binary.copy(result, binStart + 8);
  }
  return result;
}

export const closedCube: PrimitiveFixture = {
  positions: [-1,-1,-1, 1,-1,-1, 1,1,-1, -1,1,-1, -1,-1,1, 1,-1,1, 1,1,1, -1,1,1],
  indices: [0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7],
};

export function withDeclaredVertexCount(buffer: Buffer, count: number): Buffer {
  const copy = Buffer.from(buffer);
  const jsonLength = copy.readUInt32LE(12); const json = JSON.parse(copy.toString('utf8', 20, 20 + jsonLength).trim()) as Record<string, unknown>;
  const accessors = json.accessors as Array<Record<string, unknown>>;
  const position = accessors.find((item) => item.type === 'VEC3' && item.componentType === 5126);
  if (!position) throw new Error('Position accessor not found.');
  position.count = count;
  const encoded = Buffer.from(JSON.stringify(json), 'utf8'); const padded = Math.ceil(encoded.length / 4) * 4;
  const oldJsonLength = copy.readUInt32LE(12); const oldBinStart = 20 + oldJsonLength; const hasBin = oldBinStart < copy.length;
  const oldBinLength = hasBin ? copy.readUInt32LE(oldBinStart) : 0; const oldBin = hasBin ? copy.subarray(oldBinStart + 8, oldBinStart + 8 + oldBinLength) : Buffer.alloc(0);
  const newBinStart = 20 + padded; const total = 20 + padded + (hasBin ? 8 + oldBinLength : 0); const result = Buffer.alloc(total);
  result.write('glTF', 0, 'ascii'); result.writeUInt32LE(2, 4); result.writeUInt32LE(total, 8); result.writeUInt32LE(padded, 12); result.writeUInt32LE(0x4e4f534a, 16); encoded.copy(result, 20); result.fill(0x20, 20 + encoded.length, 20 + padded);
  if (hasBin) { result.writeUInt32LE(oldBinLength, newBinStart); result.writeUInt32LE(0x004e4942, newBinStart + 4); oldBin.copy(result, newBinStart + 8); }
  return result;
}
