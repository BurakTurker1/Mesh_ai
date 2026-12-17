import { createHash } from 'node:crypto';
import { QUALITY_ANALYZER_VERSION, QUALITY_PARSER_VERSION, type MetricState, type QualityAnalysis, type QualityAnalysisContext, type QualityCategory, type QualityFinding, type QualityMetric, type QualitySeverity } from '../src/quality-types';

export { QUALITY_ANALYZER_VERSION, QUALITY_PARSER_VERSION } from '../src/quality-types';
export type { QualityAnalysis, QualityAnalysisContext, QualityCategory, QualityFinding, QualityMetric, QualitySeverity } from '../src/quality-types';
export const QUALITY_LIMITS = Object.freeze({
  fileBytes: 100 * 1024 * 1024,
  jsonBytes: 8 * 1024 * 1024,
  vertices: 500_000,
  triangles: 1_000_000,
  parseMs: 45_000,
  analysisMs: 60_000,
  totalMs: 120_000,
  maxFindings: 24,
  maxAffectedIds: 8,
  maxResultBytes: 12 * 1024,
});

export type QualityAnalysisOptions = { signal?: AbortSignal; parseTimeoutMs?: number; analysisTimeoutMs?: number; totalTimeoutMs?: number; onProgress?: (progress: number, message: string) => void };

type JsonObject = Record<string, unknown>;
type Chunk = { json: JsonObject; bin: Buffer; jsonBytes: number };
type SceneInstance = { meshIndex: number; nodePath: string; matrix: number[] };
type Accessor = { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean; sparse?: unknown };
type Primitive = { meshIndex: number; primitiveIndex: number; nodePath: string; matrix: number[]; attributes: JsonObject; indices?: number; material?: number; mode: number };

class AnalysisError extends Error {
  constructor(readonly code: string, readonly category: QualityCategory, readonly severity: QualitySeverity = 'error', message = code) { super(message); }
}

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const SEVERITIES: QualitySeverity[] = ['info', 'warning', 'error', 'critical'];
const ID_SAMPLE = QUALITY_LIMITS.maxAffectedIds;
const MAX_DOCUMENT_RECORDS = 20_000;
const MAX_NODE_DEPTH = 512;
const ARRAY_TYPES: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const COMPONENT_BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const DOMAIN_WEIGHTS: Record<string, number> = { Geometry: 30, Topology: 30, Normals: 15, UV: 10, Materials: 7.5, Textures: 7.5 };
const TITLE: Record<string, string> = {
  FILE_GLB_INVALID_HEADER: 'GLB başlığı geçersiz', FILE_GLB_TRUNCATED: 'GLB dosyası kesilmiş', FILE_GLB_INVALID_JSON: 'GLB JSON bölümü okunamadı',
  FILE_GLB_UNSUPPORTED: 'GLB yapısı desteklenmiyor', FILE_SCENE_INVALID: 'Sahne yapısı geçersiz', FILE_ACCESSOR_INVALID: 'Geometri verisi geçersiz',
  FILE_ACCESSOR_UNSUPPORTED: 'Geometri verisi desteklenmiyor', FILE_INDEX_OUT_OF_RANGE: 'Üçgen indeksi vertex aralığı dışında', FILE_LIMIT_EXCEEDED: 'Analiz kaynak sınırı aşıldı',
  GEO_EMPTY_MESH: 'Mesh boş', GEO_DEGENERATE_FACE: 'Sıfır alanlı yüzey', GEO_DUPLICATE_VERTEX: 'Yinelenen vertex konumu', GEO_DUPLICATE_FACE: 'Yinelenen yüzey', GEO_MULTIPLE_COMPONENTS: 'Birden fazla bağlı bileşen',
  TOPO_BOUNDARY_EDGE: 'Açık sınır kenarları', TOPO_NON_MANIFOLD_EDGE: 'Non-manifold kenarlar', NORMAL_MISSING: 'Normal bilgisi eksik', NORMAL_NONFINITE: 'Normal değeri sonlu değil', NORMAL_ZERO_LENGTH: 'Normal uzunluğu sıfır', NORMAL_NOT_NORMALIZED: 'Normal normalize edilmemiş',
  UV_MISSING_REQUIRED: 'Doku için UV koordinatı eksik', UV_INVALID_COORDINATE: 'UV koordinatı geçersiz', MAT_INVALID_REFERENCE: 'Material referansı geçersiz', MAT_UNSUPPORTED_FEATURE: 'Material özelliği desteklenmiyor',
  TEX_INVALID_REFERENCE: 'Texture referansı geçersiz', TEX_EXTERNAL_REFERENCE: 'Harici texture doğrulanmadı', TEX_IMAGE_INVALID: 'Gömülü texture verisi geçersiz', TEX_IMAGE_DECODE_UNVERIFIED: 'Texture görüntüsü tam çözümlenmedi',
  TEX_UNSUPPORTED_FEATURE: 'Texture özelliği desteklenmiyor',
  SOURCE_CHANGED_DURING_ANALYSIS: 'Analiz sırasında kaynak baytları değişti', PARSE_TIMEOUT: 'GLB ayrıştırma süresi aşıldı', ANALYSIS_TIMEOUT: 'Geometri analiz süresi aşıldı', ANALYSIS_CANCELLED: 'Analiz iptal edildi',
  REPORT_LIMIT_REACHED: 'Bulgular görüntüleme sınırı aşıldı',
};
const ACTION: Record<string, string> = {
  FILE_GLB_INVALID_HEADER: 'Geçerli bir GLB 2.0 dosyası seçin.', FILE_GLB_TRUNCATED: 'Dosyayı yeniden dışa aktarın veya yeniden oluşturun.', FILE_GLB_INVALID_JSON: 'GLB dosyasını yeniden dışa aktarın.',
  FILE_GLB_UNSUPPORTED: 'Desteklenen GLB 2.0 triangle mesh kullanın.', FILE_SCENE_INVALID: 'Geçerli bir GLB scene ve node hiyerarşisi sağlayın.', FILE_ACCESSOR_INVALID: 'Modeli üreten uygulama veya kaynağı kontrol edin.',
  FILE_ACCESSOR_UNSUPPORTED: 'Bu GLB özelliğini destekleyen parser sürümü kullanın.', FILE_INDEX_OUT_OF_RANGE: 'Mesh indekslerini düzelterek yeniden dışa aktarın.', FILE_LIMIT_EXCEEDED: 'Daha küçük veya daha düşük poligonlu model kullanın.',
  GEO_EMPTY_MESH: 'Geometri içeren bir model kullanın.', GEO_DEGENERATE_FACE: 'Etkilenen yüzeyleri modelleme aracında inceleyin.', GEO_DUPLICATE_VERTEX: 'Yinelenen konumları seam bilgilerini koruyarak inceleyin.', GEO_DUPLICATE_FACE: 'Yinelenen yüzeyleri modelleme aracında inceleyin.', GEO_MULTIPLE_COMPONENTS: 'Bileşenlerin ayrı olması bekleniyorsa sonucu olduğu gibi değerlendirin.',
  TOPO_BOUNDARY_EDGE: 'Modelin açık yüzey gereksinimini kontrol edin.', TOPO_NON_MANIFOLD_EDGE: 'Non-manifold kenarları modelleme aracında onarın.', NORMAL_MISSING: 'Gerekliyse normal verisini üretip dışa aktarın.', NORMAL_NONFINITE: 'Normal verisini yeniden hesaplayıp dışa aktarın.', NORMAL_ZERO_LENGTH: 'Normal verisini yeniden hesaplayıp dışa aktarın.', NORMAL_NOT_NORMALIZED: 'Normal verisini normalize edin.',
  UV_MISSING_REQUIRED: 'Dokulu yüzeyler için UV açılımı oluşturun.', UV_INVALID_COORDINATE: 'UV accessor verisini modelleme aracında inceleyin.', MAT_INVALID_REFERENCE: 'Material indekslerini ve tanımlarını düzeltin.', MAT_UNSUPPORTED_FEATURE: 'Desteklenmeyen material extension özelliklerini kontrol edin.',
  TEX_INVALID_REFERENCE: 'Texture ve image referanslarını düzeltin.', TEX_EXTERNAL_REFERENCE: 'Harici texture bu analizde açılmadı; kaynakla birlikte ayrıca doğrulayın.', TEX_IMAGE_INVALID: 'Gömülü image verisini yeniden dışa aktarın.', TEX_IMAGE_DECODE_UNVERIFIED: 'Texture decode desteğiyle ayrıca doğrulayın.',
  TEX_UNSUPPORTED_FEATURE: 'Bu texture extension özelliğini destekleyen analiz sürümü kullanın.',
  SOURCE_CHANGED_DURING_ANALYSIS: 'Sabitlenmiş kaynak kopyasıyla yeniden analiz başlatın.', PARSE_TIMEOUT: 'Daha küçük bir GLB dosyası kullanın.', ANALYSIS_TIMEOUT: 'Daha düşük karmaşıklıkta bir model kullanın.', ANALYSIS_CANCELLED: 'Gerekirse analizi yeniden başlatın.',
  REPORT_LIMIT_REACHED: 'Ayrıntılı inceleme için modeli daha küçük parçalara ayırın.',
};

function isObject(value: unknown): value is JsonObject { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function integer(value: unknown, minimum = 0): value is number { return Number.isSafeInteger(value) && Number(value) >= minimum; }
function checkAbort(signal?: AbortSignal): void { if (signal?.aborted) throw new AnalysisError('ANALYSIS_CANCELLED', 'FileIntegrity', 'warning'); }
function checkDeadline(start: number, limit: number, code: string, signal?: AbortSignal): void {
  checkAbort(signal);
  if (performance.now() - start > limit) throw new AnalysisError(code, 'FileIntegrity', 'error');
}
async function yieldTurn(): Promise<void> { await new Promise<void>((resolve) => setImmediate(resolve)); }

function makeStats(): Record<string, QualityMetric> {
  const names = ['vertexCount', 'edgeCount', 'faceCount', 'triangleCount', 'boundingBoxMin', 'boundingBoxMax', 'dimensions', 'degenerateFaceCount', 'duplicateVertexCount', 'duplicateFaceCount', 'connectedComponentCount', 'boundaryEdgeCount', 'nonManifoldEdgeCount', 'missingNormalCount', 'invalidNormalCount', 'uvPrimitiveCount', 'uvInvalidCoordinateCount', 'materialCount', 'textureReferenceCount', 'missingTextureCount', 'unsupportedPrimitiveCount'];
  return Object.fromEntries(names.map((name) => [name, { value: null, state: 'unsupported' as MetricState }]));
}

function metric(value: number | number[] | null, state: MetricState = 'measured', unit?: string, method?: string): QualityMetric { return { value, state, ...(unit ? { unit } : {}), ...(method ? { method } : {}) }; }

function addFindings(target: Map<string, { category: QualityCategory; severity: QualitySeverity; count: number; ids: string[] }>, code: string, category: QualityCategory, severity: QualitySeverity, count: number, ids: string[] = []): void {
  if (count <= 0) return;
  const existing = target.get(code) ?? { category, severity, count: 0, ids: [] };
  existing.count += count;
  for (const id of ids) if (existing.ids.length < ID_SAMPLE && !existing.ids.includes(id)) existing.ids.push(id);
  target.set(code, existing);
}

function serializeFindings(values: Map<string, { category: QualityCategory; severity: QualitySeverity; count: number; ids: string[] }>): QualityFinding[] {
  const all = [...values.entries()].sort(([a], [b]) => a.localeCompare(b, 'en'));
  const selected = all.slice(0, QUALITY_LIMITS.maxFindings - (all.length > QUALITY_LIMITS.maxFindings ? 1 : 0));
  const result = selected.map(([code, value]) => ({ code, category: value.category, severity: value.severity, title: TITLE[code] ?? code, description: `${value.count} öğe etkilendi.`, affectedElementCount: value.count, affectedElementIds: value.ids.slice(0, ID_SAMPLE), suggestedAction: ACTION[code] ?? 'Kaynağı inceleyin.', isAutomaticallyRepairable: false }));
  if (all.length > QUALITY_LIMITS.maxFindings) result.push({ code: 'REPORT_LIMIT_REACHED', category: 'FileIntegrity', severity: 'warning', title: TITLE.REPORT_LIMIT_REACHED, description: `${all.length - selected.length} bulgu türü gösterim sınırını aştı.`, affectedElementCount: all.length - selected.length, affectedElementIds: [], suggestedAction: ACTION.REPORT_LIMIT_REACHED, isAutomaticallyRepairable: false });
  return result;
}

function scoreSummary(findings: QualityFinding[], applicable: Set<string>, partial: boolean): QualityAnalysis['summary'] {
  const severityCounts: Record<QualitySeverity, number> = { info: 0, warning: 0, error: 0, critical: 0 };
  for (const finding of findings) severityCounts[finding.severity] += 1;
  const domainScores: Record<string, number | null> = {};
  for (const [domain, weight] of Object.entries(DOMAIN_WEIGHTS)) {
    if (!applicable.has(domain)) { domainScores[domain] = null; continue; }
    const related = findings.filter((finding) => finding.category === domain || domain === 'Materials' && finding.category === 'Materials' || domain === 'Textures' && finding.category === 'Textures');
    let score = 100;
    if (related.some((finding) => finding.severity === 'critical' || finding.severity === 'error')) score = 0;
    else if (related.some((finding) => finding.severity === 'warning')) score = 50;
    domainScores[domain] = score;
    void weight;
  }
  let weighted = 0; let coveredWeight = 0;
  for (const [domain, weight] of Object.entries(DOMAIN_WEIGHTS)) {
    const value = domainScores[domain];
    if (value !== null && value !== undefined) { weighted += value * weight; coveredWeight += weight; }
  }
  const scoreCoveragePercent = Math.round(coveredWeight);
  return { completeness: partial ? 'partial' : 'complete', severityCounts, domainScores, overallScore: coveredWeight ? Math.round(weighted / coveredWeight) : null, scoreCoveragePercent };
}

function baseReport(context: QualityAnalysisContext, bytes: Buffer, startedAt: string): QualityAnalysis {
  return {
    schemaVersion: 1, analysisId: context.analysisId, projectScopeId: context.projectScopeId, assetId: context.assetId,
    sourceFormat: 'glb', sourceHash: createHash('sha256').update(bytes).digest('hex'), analysisProfile: context.analysisProfile ?? 'default-v1',
    analyzerVersion: QUALITY_ANALYZER_VERSION, parserVersion: QUALITY_PARSER_VERSION, status: 'failed', startedAt, completedAt: new Date().toISOString(),
    modelStatistics: makeStats(), findings: [], summary: scoreSummary([], new Set(), false),
  };
}

function failReport(report: QualityAnalysis, error: AnalysisError): QualityAnalysis {
  const findings = new Map<string, { category: QualityCategory; severity: QualitySeverity; count: number; ids: string[] }>();
  addFindings(findings, error.code, error.category, error.severity, 1);
  report.status = error.code === 'ANALYSIS_CANCELLED' ? 'cancelled' : 'failed';
  report.completedAt = new Date().toISOString();
  report.findings = serializeFindings(findings);
  report.summary = scoreSummary(report.findings, new Set(), true);
  return report;
}

function parseGlbContainer(bytes: Buffer, parseStart: number, parseTimeoutMs: number, signal?: AbortSignal): Chunk {
  if (bytes.byteLength > QUALITY_LIMITS.fileBytes) throw new AnalysisError('FILE_LIMIT_EXCEEDED', 'FileIntegrity');
  if (bytes.byteLength < 20 || bytes.toString('ascii', 0, 4) !== 'glTF' || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.byteLength) throw new AnalysisError('FILE_GLB_INVALID_HEADER', 'FileIntegrity');
  let offset = 12; let jsonChunk: Buffer | undefined; let bin: Buffer<ArrayBufferLike> = Buffer.alloc(0); let jsonBytes = 0;
  while (offset < bytes.length) {
    checkDeadline(parseStart, parseTimeoutMs, 'PARSE_TIMEOUT', signal);
    if (offset + 8 > bytes.length) throw new AnalysisError('FILE_GLB_TRUNCATED', 'FileIntegrity');
    const length = bytes.readUInt32LE(offset); const type = bytes.readUInt32LE(offset + 4); offset += 8;
    if (length % 4 !== 0 || offset + length > bytes.length) throw new AnalysisError('FILE_GLB_TRUNCATED', 'FileIntegrity');
    const chunk = bytes.subarray(offset, offset + length);
    if (!jsonChunk) {
      if (type !== 0x4e4f534a) throw new AnalysisError('FILE_GLB_INVALID_HEADER', 'FileIntegrity');
      if (length > QUALITY_LIMITS.jsonBytes) throw new AnalysisError('FILE_LIMIT_EXCEEDED', 'FileIntegrity');
      jsonChunk = chunk; jsonBytes = length;
    } else if (type === 0x004e4942) {
      if (bin.length) throw new AnalysisError('FILE_GLB_UNSUPPORTED', 'FileIntegrity');
      bin = chunk;
    }
    offset += length;
  }
  if (!jsonChunk || offset !== bytes.length) throw new AnalysisError('FILE_GLB_TRUNCATED', 'FileIntegrity');
  let json: unknown;
  try { json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(jsonChunk).replace(/[\u0000\u0020]+$/g, '')); }
  catch { throw new AnalysisError('FILE_GLB_INVALID_JSON', 'FileIntegrity'); }
  if (!isObject(json) || !isObject(json.asset) || json.asset.version !== '2.0') throw new AnalysisError('FILE_GLB_UNSUPPORTED', 'FileIntegrity');
  return { json, bin, jsonBytes };
}

function numberArray(value: unknown, length: number): number[] | undefined {
  if (!Array.isArray(value) || value.length !== length || !value.every((item) => typeof item === 'number' && Number.isFinite(item))) return undefined;
  return value as number[];
}

function identity(): number[] { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }

function localMatrix(node: JsonObject): number[] {
  if (node.matrix !== undefined) {
    const matrix = numberArray(node.matrix, 16);
    if (!matrix || node.translation !== undefined || node.rotation !== undefined || node.scale !== undefined) throw new AnalysisError('FILE_SCENE_INVALID', 'FileIntegrity');
    return matrix;
  }
  const translation = node.translation === undefined ? [0, 0, 0] : numberArray(node.translation, 3);
  const rotation = node.rotation === undefined ? [0, 0, 0, 1] : numberArray(node.rotation, 4);
  const scale = node.scale === undefined ? [1, 1, 1] : numberArray(node.scale, 3);
  if (!translation || !rotation || !scale) throw new AnalysisError('FILE_SCENE_INVALID', 'FileIntegrity');
  const [x, y, z, w] = rotation; const qLength = Math.hypot(x, y, z, w);
  if (qLength < 1e-12 || Math.abs(qLength - 1) > 1e-3) throw new AnalysisError('FILE_SCENE_INVALID', 'FileIntegrity');
  const qx = x / qLength; const qy = y / qLength; const qz = z / qLength; const qw = w / qLength;
  const [sx, sy, sz] = scale;
  return [
    (1 - 2 * (qy * qy + qz * qz)) * sx, (2 * (qx * qy + qz * qw)) * sx, (2 * (qx * qz - qy * qw)) * sx, 0,
    (2 * (qx * qy - qz * qw)) * sy, (1 - 2 * (qx * qx + qz * qz)) * sy, (2 * (qy * qz + qx * qw)) * sy, 0,
    (2 * (qx * qz + qy * qw)) * sz, (2 * (qy * qz - qx * qw)) * sz, (1 - 2 * (qx * qx + qy * qy)) * sz, 0,
    translation[0], translation[1], translation[2], 1,
  ];
}

function multiply(a: number[], b: number[]): number[] {
  const result = new Array<number>(16).fill(0);
  for (let column = 0; column < 4; column += 1) for (let row = 0; row < 4; row += 1) for (let k = 0; k < 4; k += 1) result[column * 4 + row] += a[k * 4 + row] * b[column * 4 + k];
  return result;
}

function sceneInstances(json: JsonObject): SceneInstance[] {
  if (!Array.isArray(json.scenes) || json.scenes.length === 0 || !Array.isArray(json.nodes)) throw new AnalysisError('FILE_SCENE_INVALID', 'FileIntegrity');
  if (json.nodes.length > MAX_DOCUMENT_RECORDS) throw new AnalysisError('FILE_LIMIT_EXCEEDED', 'FileIntegrity');
  const sceneIndex = json.scene === undefined ? 0 : json.scene;
  if (!integer(sceneIndex) || !isObject(json.scenes[sceneIndex])) throw new AnalysisError('FILE_SCENE_INVALID', 'FileIntegrity');
  const scene = json.scenes[sceneIndex] as JsonObject;
  if (!Array.isArray(scene.nodes) || scene.nodes.length > MAX_DOCUMENT_RECORDS) throw new AnalysisError('FILE_SCENE_INVALID', 'FileIntegrity');
  const nodes = json.nodes as unknown[]; const active = new Set<number>(); const visited = new Set<number>(); const instances: SceneInstance[] = [];
  const stack: Array<{ index: unknown; parent: number[]; path: string; depth: number; exit?: boolean }> = [];
  for (let i = scene.nodes.length - 1; i >= 0; i -= 1) stack.push({ index: scene.nodes[i], parent: identity(), path: '', depth: 0 });
  while (stack.length) {
    const item = stack.pop()!;
    if (!integer(item.index) || item.index >= nodes.length || !isObject(nodes[item.index])) throw new AnalysisError('FILE_SCENE_INVALID', 'FileIntegrity');
    const nodeIndex = item.index;
    if (item.exit) { active.delete(nodeIndex); continue; }
    if (active.has(nodeIndex)) throw new AnalysisError('FILE_SCENE_INVALID', 'FileIntegrity', 'error', 'Cycle in node hierarchy');
    if (visited.has(nodeIndex)) throw new AnalysisError('FILE_SCENE_INVALID', 'FileIntegrity', 'error', 'Node has multiple scene references');
    if (item.depth > MAX_NODE_DEPTH) throw new AnalysisError('FILE_LIMIT_EXCEEDED', 'FileIntegrity');
    visited.add(nodeIndex);
    const node = nodes[nodeIndex] as JsonObject; const nodePath = item.path ? `${item.path}.${nodeIndex}` : String(nodeIndex); const matrix = multiply(item.parent, localMatrix(node));
    if (node.mesh !== undefined) {
      if (!integer(node.mesh) || !Array.isArray(json.meshes) || node.mesh >= json.meshes.length) throw new AnalysisError('FILE_SCENE_INVALID', 'FileIntegrity');
      instances.push({ meshIndex: node.mesh, nodePath, matrix });
      if (instances.length > MAX_DOCUMENT_RECORDS) throw new AnalysisError('FILE_LIMIT_EXCEEDED', 'FileIntegrity');
    }
    active.add(nodeIndex); stack.push({ index: nodeIndex, parent: item.parent, path: item.path, depth: item.depth, exit: true });
    if (node.children !== undefined) {
      if (!Array.isArray(node.children) || node.children.length > MAX_DOCUMENT_RECORDS) throw new AnalysisError('FILE_SCENE_INVALID', 'FileIntegrity');
      for (let i = node.children.length - 1; i >= 0; i -= 1) stack.push({ index: node.children[i], parent: matrix, path: nodePath, depth: item.depth + 1 });
    }
  }
  return instances;
}

function getArray(json: JsonObject, key: string): unknown[] { const value = json[key]; if (value === undefined) return []; if (!Array.isArray(value)) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'FileIntegrity'); return value; }

function getAccessor(index: unknown, json: JsonObject, bin: Buffer, expectedType: string, allowedComponents: number[], purpose: string): { accessor: Accessor; view: JsonObject; start: number; stride: number; components: number; bytesPerComponent: number } {
  const accessors = getArray(json, 'accessors'); const views = getArray(json, 'bufferViews');
  if (!integer(index) || index >= accessors.length || !isObject(accessors[index])) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'FileIntegrity');
  const accessor = accessors[index] as unknown as Accessor;
  if (!integer(accessor.count) || !allowedComponents.includes(accessor.componentType) || accessor.type !== expectedType || accessor.sparse !== undefined) throw new AnalysisError(accessor.sparse !== undefined ? 'FILE_ACCESSOR_UNSUPPORTED' : 'FILE_ACCESSOR_INVALID', 'FileIntegrity');
  if (accessor.normalized === true && (accessor.componentType === 5126 || purpose === 'POSITION' || purpose === 'NORMAL' || purpose === 'indices')) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'FileIntegrity');
  if (accessor.bufferView === undefined) throw new AnalysisError('FILE_ACCESSOR_UNSUPPORTED', 'FileIntegrity', 'error', `${purpose} accessor has no bufferView`);
  if (!integer(accessor.bufferView) || accessor.bufferView >= views.length || !isObject(views[accessor.bufferView])) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'FileIntegrity');
  const view = views[accessor.bufferView] as JsonObject;
  const viewOffset = view.byteOffset === undefined ? 0 : view.byteOffset;
  if (!integer(viewOffset) || !integer(view.byteLength) || !Number.isSafeInteger(viewOffset + Number(view.byteLength)) || view.buffer !== 0 || viewOffset + Number(view.byteLength) > bin.length) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'FileIntegrity');
  const components = ARRAY_TYPES[expectedType]; const bytesPerComponent = COMPONENT_BYTES[accessor.componentType];
  const elementBytes = components * bytesPerComponent; const accessorOffset = accessor.byteOffset === undefined ? 0 : accessor.byteOffset;
  const rawStride: unknown = view.byteStride;
  if (rawStride !== undefined && !integer(rawStride)) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'FileIntegrity');
  const stride: number = rawStride === undefined ? elementBytes : rawStride as number;
  const endOffset = accessorOffset + Math.max(0, accessor.count - 1) * stride + elementBytes;
  if (!integer(accessorOffset) || !Number.isSafeInteger(endOffset) || stride < elementBytes || stride % bytesPerComponent !== 0 || rawStride !== undefined && (stride > 252 || stride % 4 !== 0) || accessorOffset % bytesPerComponent !== 0 || accessor.count > 0 && endOffset > Number(view.byteLength)) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'FileIntegrity');
  return { accessor, view, start: viewOffset + accessorOffset, stride, components, bytesPerComponent };
}

function componentValue(data: DataView, offset: number, componentType: number, normalized = false): number {
  switch (componentType) {
    case 5120: { const value = data.getInt8(offset); return normalized ? Math.max(value / 127, -1) : value; }
    case 5121: { const value = data.getUint8(offset); return normalized ? value / 255 : value; }
    case 5122: { const value = data.getInt16(offset, true); return normalized ? Math.max(value / 32767, -1) : value; }
    case 5123: { const value = data.getUint16(offset, true); return normalized ? value / 65535 : value; }
    case 5125: return data.getUint32(offset, true);
    case 5126: return data.getFloat32(offset, true);
    default: throw new AnalysisError('FILE_ACCESSOR_INVALID', 'FileIntegrity');
  }
}

async function readAccessor(index: unknown, json: JsonObject, bin: Buffer, type: string, components: number[], purpose: string, parseStart: number, parseTimeoutMs: number, signal?: AbortSignal): Promise<Float64Array> {
  const details = getAccessor(index, json, bin, type, components, purpose);
  const values = new Float64Array(details.accessor.count * details.components);
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  for (let i = 0; i < details.accessor.count; i += 1) {
    if (i % 8192 === 0) { checkDeadline(parseStart, parseTimeoutMs, 'PARSE_TIMEOUT', signal); await yieldTurn(); }
    for (let c = 0; c < details.components; c += 1) values[i * details.components + c] = componentValue(view, details.start + i * details.stride + c * details.bytesPerComponent, details.accessor.componentType, details.accessor.normalized === true);
  }
  return values;
}

function validateBuffers(json: JsonObject, binLength: number): void {
  const buffers = getArray(json, 'buffers');
  if (buffers.length > 1 || buffers.length === 0 && binLength > 0 || buffers.some((buffer) => !isObject(buffer) || buffer.uri !== undefined || !integer(buffer.byteLength) || Number(buffer.byteLength) > binLength || binLength - Number(buffer.byteLength) > 3)) throw new AnalysisError('FILE_GLB_UNSUPPORTED', 'FileIntegrity');
  if (getArray(json, 'bufferViews').some((view) => !isObject(view))) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'FileIntegrity');
}

function textureSlots(material: JsonObject): Array<{ slot: string; info: JsonObject }> {
  const slots: Array<{ slot: string; info: JsonObject }> = [];
  const pbr = isObject(material.pbrMetallicRoughness) ? material.pbrMetallicRoughness : {};
  for (const [slot, value] of [['baseColorTexture', pbr.baseColorTexture], ['metallicRoughnessTexture', pbr.metallicRoughnessTexture], ['normalTexture', material.normalTexture], ['occlusionTexture', material.occlusionTexture], ['emissiveTexture', material.emissiveTexture]] as Array<[string, unknown]>) if (isObject(value)) slots.push({ slot, info: value });
  return slots;
}

function signatureOkay(mime: unknown, data: Buffer): boolean {
  if (mime === 'image/png') return data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mime === 'image/jpeg') return data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (mime === 'image/webp') return data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP';
  return false;
}

function analyzeMaterials(json: JsonObject, bin: Buffer, findings: Map<string, { category: QualityCategory; severity: QualitySeverity; count: number; ids: string[] }>): { materials: number; textureReferences: number; missingTextures: number; partial: boolean } {
  const materials = getArray(json, 'materials'); const textures = getArray(json, 'textures'); const images = getArray(json, 'images'); const views = getArray(json, 'bufferViews');
  if ([materials, textures, images, views].some((items) => items.length > MAX_DOCUMENT_RECORDS)) throw new AnalysisError('FILE_LIMIT_EXCEEDED', 'FileIntegrity');
  let textureReferences = 0; let missingTextures = 0; let partial = false;
  for (const [mi, raw] of materials.entries()) {
    if (!isObject(raw)) { addFindings(findings, 'MAT_INVALID_REFERENCE', 'Materials', 'error', 1, [`material:${mi}`]); continue; }
    for (const ext of Object.keys(isObject(raw.extensions) ? raw.extensions : {})) { addFindings(findings, 'MAT_UNSUPPORTED_FEATURE', 'Materials', 'warning', 1, [`material:${mi}:${ext}`]); partial = true; }
    const pbr = isObject(raw.pbrMetallicRoughness) ? raw.pbrMetallicRoughness : {};
    for (const [key, value, length] of [['baseColorFactor', pbr.baseColorFactor, 4], ['emissiveFactor', raw.emissiveFactor, 3]] as Array<[string, unknown, number]>) {
      if (value !== undefined && (!Array.isArray(value) || value.length !== length || !value.every((n) => typeof n === 'number' && Number.isFinite(n)))) addFindings(findings, 'MAT_INVALID_REFERENCE', 'Materials', 'error', 1, [`material:${mi}:${key}`]);
    }
    for (const { slot, info } of textureSlots(raw)) {
      textureReferences += 1;
      const ti = info.index;
      if (!integer(ti) || ti >= textures.length || !isObject(textures[ti])) { addFindings(findings, 'TEX_INVALID_REFERENCE', 'Textures', 'error', 1, [`material:${mi}:${slot}`]); missingTextures += 1; continue; }
      const texture = textures[ti] as JsonObject;
      if (isObject(texture.extensions) && Object.keys(texture.extensions).length > 0) {
        addFindings(findings, 'TEX_UNSUPPORTED_FEATURE', 'Textures', 'warning', 1, [`texture:${ti}`]); partial = true; continue;
      }
      const imageIndex = texture.source;
      if (!integer(imageIndex) || imageIndex >= images.length || !isObject(images[imageIndex])) { addFindings(findings, 'TEX_INVALID_REFERENCE', 'Textures', 'error', 1, [`texture:${ti}`]); missingTextures += 1; continue; }
      const image = images[imageIndex] as JsonObject;
      if (typeof image.uri === 'string') {
        addFindings(findings, 'TEX_EXTERNAL_REFERENCE', 'Textures', 'warning', 1, [`image:${imageIndex}`]);
        partial = true; continue;
      }
      if (!integer(image.bufferView) || image.bufferView >= views.length || !isObject(views[image.bufferView])) { addFindings(findings, 'TEX_INVALID_REFERENCE', 'Textures', 'error', 1, [`image:${imageIndex}`]); missingTextures += 1; continue; }
      const view = views[image.bufferView] as JsonObject; const offset = view.byteOffset === undefined ? 0 : view.byteOffset; const length = view.byteLength;
      if (!integer(offset) || !integer(length) || offset + length > bin.length || !signatureOkay(image.mimeType, bin.subarray(offset, offset + length))) { addFindings(findings, 'TEX_IMAGE_INVALID', 'Textures', 'error', 1, [`image:${imageIndex}`]); missingTextures += 1; continue; }
      addFindings(findings, 'TEX_IMAGE_DECODE_UNVERIFIED', 'Textures', 'info', 1, [`image:${imageIndex}`]); partial = true;
    }
  }
  return { materials: materials.length, textureReferences, missingTextures, partial };
}

function edgeKey(a: number, b: number): bigint { const x = Math.min(a, b); const y = Math.max(a, b); return (BigInt(x) << 32n) | BigInt(y); }
function faceKey(a: number, b: number, c: number): bigint { const values = [a, b, c].sort((x, y) => x - y); return (BigInt(values[0]) << 40n) | (BigInt(values[1]) << 20n) | BigInt(values[2]); }

class UnionFind {
  private readonly parent: Uint32Array;
  private readonly rank: Uint8Array;
  constructor(size: number) { this.parent = new Uint32Array(size); this.rank = new Uint8Array(size); for (let i = 0; i < size; i += 1) this.parent[i] = i; }
  find(value: number): number { let root = value; while (this.parent[root] !== root) root = this.parent[root]; while (this.parent[value] !== value) { const next = this.parent[value]; this.parent[value] = root; value = next; } return root; }
  union(a: number, b: number): void { let x = this.find(a); let y = this.find(b); if (x === y) return; if (this.rank[x] < this.rank[y]) [x, y] = [y, x]; this.parent[y] = x; if (this.rank[x] === this.rank[y]) this.rank[x] += 1; }
}

async function duplicatePositions(values: Float64Array, vertexCount: number, parseStart: number, parseTimeoutMs: number, analysisStart: number, analysisTimeoutMs: number, signal?: AbortSignal): Promise<{ count: number; first: number[] }> {
  const indices = Array.from({ length: vertexCount }, (_, i) => i);
  indices.sort((a, b) => values[a * 3] - values[b * 3] || values[a * 3 + 1] - values[b * 3 + 1] || values[a * 3 + 2] - values[b * 3 + 2] || a - b);
  let count = 0; const first: number[] = [];
  for (let i = 1; i < indices.length; i += 1) {
    if (i % 16384 === 0) { checkDeadline(analysisStart, analysisTimeoutMs, 'ANALYSIS_TIMEOUT', signal); await yieldTurn(); }
    const a = indices[i - 1] * 3; const b = indices[i] * 3;
    if (values[a] === values[b] && values[a + 1] === values[b + 1] && values[a + 2] === values[b + 2]) { count += 1; if (first.length < ID_SAMPLE) first.push(indices[i]); }
  }
  checkDeadline(parseStart, parseTimeoutMs, 'PARSE_TIMEOUT', signal);
  return { count, first };
}

function matrixPoint(matrix: number[], x: number, y: number, z: number): [number, number, number] {
  const w = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15];
  if (!Number.isFinite(w) || Math.abs(w) < 1e-12) throw new AnalysisError('FILE_SCENE_INVALID', 'Geometry');
  const point: [number, number, number] = [(matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12]) / w, (matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13]) / w, (matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14]) / w];
  if (!point.every(Number.isFinite)) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'Geometry');
  return point;
}

async function analyze(bytes: Buffer, context: QualityAnalysisContext, options: QualityAnalysisOptions, report: QualityAnalysis): Promise<QualityAnalysis> {
  const signal = options.signal; const totalStart = performance.now(); const parseStart = performance.now();
  const parseTimeoutMs = Math.min(QUALITY_LIMITS.parseMs, options.parseTimeoutMs ?? QUALITY_LIMITS.parseMs);
  const analysisTimeoutMs = Math.min(QUALITY_LIMITS.analysisMs, options.analysisTimeoutMs ?? QUALITY_LIMITS.analysisMs);
  const totalTimeoutMs = Math.min(QUALITY_LIMITS.totalMs, options.totalTimeoutMs ?? QUALITY_LIMITS.totalMs);
  const chunk = parseGlbContainer(bytes, parseStart, parseTimeoutMs, signal); validateBuffers(chunk.json, chunk.bin.length);
  options.onProgress?.(8, 'GLB başlığı ve sahne verisi doğrulandı');
  const instances = sceneInstances(chunk.json); const meshes = getArray(chunk.json, 'meshes');
  const primitives: Primitive[] = [];
  for (const instance of instances) {
    const mesh = meshes[instance.meshIndex]; if (!isObject(mesh) || !Array.isArray(mesh.primitives)) throw new AnalysisError('FILE_SCENE_INVALID', 'FileIntegrity');
    for (const [primitiveIndex, raw] of mesh.primitives.entries()) {
      if (!isObject(raw) || !isObject(raw.attributes) || !integer(raw.attributes.POSITION)) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'FileIntegrity');
      primitives.push({ meshIndex: instance.meshIndex, primitiveIndex, nodePath: instance.nodePath, matrix: instance.matrix, attributes: raw.attributes, indices: raw.indices as number | undefined, material: raw.material as number | undefined, mode: raw.mode === undefined ? 4 : Number(raw.mode) });
      if (primitives.length > MAX_DOCUMENT_RECORDS) throw new AnalysisError('FILE_LIMIT_EXCEEDED', 'FileIntegrity');
    }
  }
  const findings = new Map<string, { category: QualityCategory; severity: QualitySeverity; count: number; ids: string[] }>();
  let preflightVertices = 0; let preflightTriangles = 0; let unsupportedPrimitives = 0;
  const accessors = getArray(chunk.json, 'accessors');
  for (const primitive of primitives) {
    const position = accessors[primitive.attributes.POSITION as number];
    if (!isObject(position) || !integer(position.count)) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'FileIntegrity');
    if (primitive.mode !== 4) { unsupportedPrimitives += 1; continue; }
    preflightVertices += Number(position.count);
    let count = Number(position.count);
    if (primitive.indices !== undefined) { const idx = accessors[primitive.indices]; if (!isObject(idx) || !integer(idx.count)) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'FileIntegrity'); count = Number(idx.count); }
    if (count % 3 !== 0) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'FileIntegrity');
    preflightTriangles += count / 3;
    if (preflightVertices > QUALITY_LIMITS.vertices || preflightTriangles > QUALITY_LIMITS.triangles) throw new AnalysisError('FILE_LIMIT_EXCEEDED', 'FileIntegrity');
  }
  if (unsupportedPrimitives) addFindings(findings, 'FILE_GLB_UNSUPPORTED', 'FileIntegrity', 'warning', unsupportedPrimitives, primitives.filter((item) => item.mode !== 4).slice(0, ID_SAMPLE).map((item) => `mesh:${item.meshIndex}:primitive:${item.primitiveIndex}`));
  let vertices = 0; let faces = 0; let edges = 0; let triangles = 0; let degenerate = 0; let duplicateVertexCount = 0; let duplicateFaceCount = 0; let components = 0; let boundaryEdges = 0; let nonManifoldEdges = 0; let missingNormals = 0; let invalidNormals = 0; let uvPrimitives = 0; let invalidUvs = 0; let min = [Infinity, Infinity, Infinity]; let max = [-Infinity, -Infinity, -Infinity];
  const geometryAvailable = unsupportedPrimitives === 0; const topologyAvailable = unsupportedPrimitives === 0; let normalsAvailable = true; let uvApplicable = false; let materialsApplicable = false; let partial = unsupportedPrimitives > 0;
  const analysisStart = performance.now();

  for (let pi = 0; pi < primitives.length; pi += 1) {
    checkDeadline(analysisStart, analysisTimeoutMs, 'ANALYSIS_TIMEOUT', signal);
    checkDeadline(totalStart, totalTimeoutMs, 'ANALYSIS_TIMEOUT', signal);
    const primitive = primitives[pi]; if (primitive.mode !== 4) continue;
    const prefix = `mesh:${primitive.meshIndex}:primitive:${primitive.primitiveIndex}:node:${primitive.nodePath}`;
    const positionDetails = getAccessor(primitive.attributes.POSITION, chunk.json, chunk.bin, 'VEC3', [5126], 'POSITION');
    const localPositions = await readAccessor(primitive.attributes.POSITION, chunk.json, chunk.bin, 'VEC3', [5126], 'POSITION', parseStart, parseTimeoutMs, signal);
    const vertexCount = positionDetails.accessor.count; vertices += vertexCount;
    for (let vi = 0; vi < vertexCount; vi += 1) {
      if (vi % 16384 === 0) { checkDeadline(analysisStart, analysisTimeoutMs, 'ANALYSIS_TIMEOUT', signal); checkDeadline(totalStart, totalTimeoutMs, 'ANALYSIS_TIMEOUT', signal); options.onProgress?.(Math.min(70, 12 + Math.floor(((vertices + vi) / Math.max(1, preflightVertices)) * 58)), 'Geometri ve normaller analiz ediliyor'); await yieldTurn(); }
      const x = localPositions[vi * 3]; const y = localPositions[vi * 3 + 1]; const z = localPositions[vi * 3 + 2];
      if (![x, y, z].every(Number.isFinite)) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'Geometry');
      const point = matrixPoint(primitive.matrix, x, y, z);
      for (let axis = 0; axis < 3; axis += 1) { min[axis] = Math.min(min[axis], point[axis]); max[axis] = Math.max(max[axis], point[axis]); }
    }
    options.onProgress?.(Math.min(78, 12 + Math.floor(((pi + 1) / Math.max(1, primitives.length)) * 66)), `Geometri analiz ediliyor (${pi + 1}/${primitives.length})`);
    const duplicatePositionsResult = await duplicatePositions(localPositions, vertexCount, parseStart, parseTimeoutMs, analysisStart, analysisTimeoutMs, signal);
    duplicateVertexCount += duplicatePositionsResult.count;
    if (duplicatePositionsResult.count) addFindings(findings, 'GEO_DUPLICATE_VERTEX', 'Geometry', 'info', duplicatePositionsResult.count, duplicatePositionsResult.first.map((id) => `${prefix}:vertex:${id}`));

    let indexValues: Float64Array;
    if (primitive.indices === undefined) { indexValues = new Float64Array(vertexCount); for (let i = 0; i < vertexCount; i += 1) indexValues[i] = i; }
    else indexValues = await readAccessor(primitive.indices, chunk.json, chunk.bin, 'SCALAR', [5121, 5123, 5125], 'indices', parseStart, parseTimeoutMs, signal);
    if (indexValues.length % 3 !== 0) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'FileIntegrity');
    const triangleCount = indexValues.length / 3; faces += triangleCount; triangles += triangleCount;
    for (const index of indexValues) if (!Number.isInteger(index) || index < 0 || index >= vertexCount) throw new AnalysisError('FILE_INDEX_OUT_OF_RANGE', 'FileIntegrity');

    let normalMissingInPrimitive = 0;
    if (primitive.attributes.NORMAL === undefined) { normalMissingInPrimitive = vertexCount; missingNormals += vertexCount; normalsAvailable = false; addFindings(findings, 'NORMAL_MISSING', 'Normals', 'warning', vertexCount, [`${prefix}:normal`]); }
    else {
      const normalAccessor = getAccessor(primitive.attributes.NORMAL, chunk.json, chunk.bin, 'VEC3', [5126], 'NORMAL');
      if (normalAccessor.accessor.count !== vertexCount) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'Normals');
      const normalValues = await readAccessor(primitive.attributes.NORMAL, chunk.json, chunk.bin, 'VEC3', [5126], 'NORMAL', parseStart, parseTimeoutMs, signal);
      for (let ni = 0; ni < vertexCount; ni += 1) {
        if (ni % 16384 === 0) { checkDeadline(analysisStart, analysisTimeoutMs, 'ANALYSIS_TIMEOUT', signal); checkDeadline(totalStart, totalTimeoutMs, 'ANALYSIS_TIMEOUT', signal); await yieldTurn(); }
        const x = normalValues[ni * 3]; const y = normalValues[ni * 3 + 1]; const z = normalValues[ni * 3 + 2]; const length = Math.hypot(x, y, z); const id = `${prefix}:normal:${ni}`;
        if (![x, y, z].every(Number.isFinite)) { invalidNormals += 1; addFindings(findings, 'NORMAL_NONFINITE', 'Normals', 'error', 1, [id]); }
        else if (length < 1e-12) { invalidNormals += 1; addFindings(findings, 'NORMAL_ZERO_LENGTH', 'Normals', 'error', 1, [id]); }
        else if (Math.abs(length - 1) > 1e-3) { invalidNormals += 1; addFindings(findings, 'NORMAL_NOT_NORMALIZED', 'Normals', 'warning', 1, [id]); }
      }
    }
    void normalMissingInPrimitive;

    if (primitive.attributes.TEXCOORD_0 !== undefined) {
      uvApplicable = true; uvPrimitives += 1;
      const uvAccessor = getAccessor(primitive.attributes.TEXCOORD_0, chunk.json, chunk.bin, 'VEC2', [5126, 5121, 5123], 'TEXCOORD_0');
      if ((uvAccessor.accessor.componentType !== 5126 && uvAccessor.accessor.normalized !== true) || uvAccessor.accessor.count !== vertexCount) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'UV');
      const uvValues = await readAccessor(primitive.attributes.TEXCOORD_0, chunk.json, chunk.bin, 'VEC2', [5126, 5121, 5123], 'TEXCOORD_0', parseStart, parseTimeoutMs, signal);
      for (let ui = 0; ui < uvValues.length / 2; ui += 1) {
        if (!Number.isFinite(uvValues[ui * 2]) || !Number.isFinite(uvValues[ui * 2 + 1])) { invalidUvs += 1; addFindings(findings, 'UV_INVALID_COORDINATE', 'UV', 'error', 1, [`${prefix}:uv:${ui}`]); }
      }
    }

    const materials = getArray(chunk.json, 'materials'); const materialIndex = primitive.material;
    if (materialIndex !== undefined) {
      materialsApplicable = true;
      if (!integer(materialIndex) || materialIndex >= materials.length || !isObject(materials[materialIndex])) addFindings(findings, 'MAT_INVALID_REFERENCE', 'Materials', 'error', 1, [`${prefix}:material:${materialIndex}`]);
      else {
        const mat = materials[materialIndex] as JsonObject; const hasTexture = textureSlots(mat).length > 0;
        if (hasTexture && primitive.attributes.TEXCOORD_0 === undefined) addFindings(findings, 'UV_MISSING_REQUIRED', 'UV', 'error', 1, [`${prefix}:texcoord0`]);
      }
    }

    const validEdges = new BigUint64Array(indexValues.length); let validEdgeCount = 0; const allEdges = new BigUint64Array(indexValues.length); const faceKeys = new BigUint64Array(triangleCount); const union = new UnionFind(vertexCount); let usedFaceVertices = 0;
    const used = new Uint8Array(vertexCount);
    for (let ti = 0; ti < triangleCount; ti += 1) {
      if (ti % 8192 === 0) { checkDeadline(analysisStart, analysisTimeoutMs, 'ANALYSIS_TIMEOUT', signal); await yieldTurn(); }
      const a = indexValues[ti * 3]; const b = indexValues[ti * 3 + 1]; const c = indexValues[ti * 3 + 2];
      faceKeys[ti] = faceKey(a, b, c); allEdges[ti * 3] = edgeKey(a, b); allEdges[ti * 3 + 1] = edgeKey(b, c); allEdges[ti * 3 + 2] = edgeKey(c, a);
      const ax = localPositions[a * 3]; const ay = localPositions[a * 3 + 1]; const az = localPositions[a * 3 + 2]; const bx = localPositions[b * 3]; const by = localPositions[b * 3 + 1]; const bz = localPositions[b * 3 + 2]; const cx = localPositions[c * 3]; const cy = localPositions[c * 3 + 1]; const cz = localPositions[c * 3 + 2];
      const area2 = Math.hypot((by - ay) * (cz - az) - (bz - az) * (cy - ay), (bz - az) * (cx - ax) - (bx - ax) * (cz - az), (bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
      if (!Number.isFinite(area2)) throw new AnalysisError('FILE_ACCESSOR_INVALID', 'Geometry');
      if (area2 <= 1e-12) { degenerate += 1; addFindings(findings, 'GEO_DEGENERATE_FACE', 'Geometry', 'error', 1, [`${prefix}:face:${ti}`]); continue; }
      used[a] = 1; used[b] = 1; used[c] = 1; union.union(a, b); union.union(b, c); validEdges[validEdgeCount++] = edgeKey(a, b); validEdges[validEdgeCount++] = edgeKey(b, c); validEdges[validEdgeCount++] = edgeKey(c, a);
    }
    for (const flag of used) if (flag) usedFaceVertices += 1;
    const roots = new Set<number>(); for (let vi = 0; vi < vertexCount; vi += 1) if (used[vi]) roots.add(union.find(vi));
    components += roots.size;
    faceKeys.sort(); let duplicates = 0; const faceSamples: string[] = [];
    for (let i = 1; i < faceKeys.length; i += 1) if (faceKeys[i] === faceKeys[i - 1]) { duplicates += 1; if (faceSamples.length < ID_SAMPLE) faceSamples.push(`${prefix}:face:${i}`); }
    duplicateFaceCount += duplicates; if (duplicates) addFindings(findings, 'GEO_DUPLICATE_FACE', 'Geometry', 'error', duplicates, faceSamples);
    allEdges.sort(); for (let i = 0; i < allEdges.length; i += 1) if (i === 0 || allEdges[i] !== allEdges[i - 1]) edges += 1;
    const usedValidEdges = validEdges.subarray(0, validEdgeCount); usedValidEdges.sort();
    for (let i = 0; i < usedValidEdges.length;) { let end = i + 1; while (end < usedValidEdges.length && usedValidEdges[end] === usedValidEdges[i]) end += 1; const incidence = end - i; if (incidence === 1) { boundaryEdges += 1; addFindings(findings, 'TOPO_BOUNDARY_EDGE', 'Topology', 'warning', 1, [`${prefix}:edge:${usedValidEdges[i].toString(16)}`]); } else if (incidence > 2) { nonManifoldEdges += 1; addFindings(findings, 'TOPO_NON_MANIFOLD_EDGE', 'Topology', 'error', 1, [`${prefix}:edge:${usedValidEdges[i].toString(16)}`]); } i = end; }
    void usedFaceVertices;
  }

  checkDeadline(analysisStart, analysisTimeoutMs, 'ANALYSIS_TIMEOUT', signal);
  checkDeadline(totalStart, totalTimeoutMs, 'ANALYSIS_TIMEOUT', signal);
  if (vertices === 0 || triangles === 0) addFindings(findings, 'GEO_EMPTY_MESH', 'Geometry', 'error', 1, ['scene']);
  if (components > 1) addFindings(findings, 'GEO_MULTIPLE_COMPONENTS', 'Geometry', 'info', components, ['scene']);
  const materialSummary = analyzeMaterials(chunk.json, chunk.bin, findings); partial ||= materialSummary.partial;
  options.onProgress?.(92, 'Material ve texture referansları denetleniyor');
  if (materialSummary.textureReferences > 0) {
    uvApplicable = true;
    // UV findings are only required for primitives whose material actually references an image.
    // The material pass marks this per primitive above.
  }

  const stats = report.modelStatistics;
  stats.vertexCount = metric(geometryAvailable ? vertices : null, geometryAvailable ? 'measured' : 'unsupported', 'vertex', 'GLB active-scene primitive accessor counts');
  stats.edgeCount = metric(geometryAvailable ? edges : null, geometryAvailable ? 'measured' : 'unsupported', 'edge', 'Unique undirected index pairs per primitive');
  stats.faceCount = metric(geometryAvailable ? faces : null, geometryAvailable ? 'measured' : 'unsupported', 'face', 'Triangle-list faces');
  stats.triangleCount = metric(geometryAvailable ? triangles : null, geometryAvailable ? 'measured' : 'unsupported', 'triangle', 'GLB mode TRIANGLES');
  const hasBounds = min.every(Number.isFinite) && max.every(Number.isFinite);
  stats.boundingBoxMin = metric(hasBounds ? min : null, hasBounds ? 'measured' : 'not_applicable', 'GLB coordinate unit', 'Active-scene world transform');
  stats.boundingBoxMax = metric(hasBounds ? max : null, hasBounds ? 'measured' : 'not_applicable', 'GLB coordinate unit', 'Active-scene world transform');
  stats.dimensions = metric(hasBounds ? max.map((value, index) => value - min[index]) : null, hasBounds ? 'measured' : 'not_applicable', 'GLB coordinate unit', 'max - min');
  stats.degenerateFaceCount = metric(geometryAvailable ? degenerate : null, geometryAvailable ? 'measured' : 'unsupported', 'face');
  stats.duplicateVertexCount = metric(geometryAvailable ? duplicateVertexCount : null, geometryAvailable ? 'measured' : 'unsupported', 'vertex', 'Exact position equality within primitive; no welding');
  stats.duplicateFaceCount = metric(geometryAvailable ? duplicateFaceCount : null, geometryAvailable ? 'measured' : 'unsupported', 'face', 'Sorted vertex-index triples within primitive');
  stats.connectedComponentCount = metric(topologyAvailable ? components : null, topologyAvailable ? 'measured' : 'unsupported', 'component', 'Non-degenerate triangle edge graph per primitive');
  stats.boundaryEdgeCount = metric(topologyAvailable ? boundaryEdges : null, topologyAvailable ? 'measured' : 'unsupported', 'edge', 'One incident non-degenerate face');
  stats.nonManifoldEdgeCount = metric(topologyAvailable ? nonManifoldEdges : null, topologyAvailable ? 'measured' : 'unsupported', 'edge', 'More than two incident non-degenerate faces');
  stats.missingNormalCount = metric(missingNormals, 'measured', 'vertex');
  stats.invalidNormalCount = metric(invalidNormals, 'measured', 'normal');
  stats.uvPrimitiveCount = metric(uvPrimitives, uvApplicable ? 'measured' : 'not_applicable', 'primitive');
  stats.uvInvalidCoordinateCount = metric(invalidUvs, uvApplicable ? 'measured' : 'not_applicable', 'coordinate');
  stats.materialCount = metric(materialSummary.materials, materialsApplicable || materialSummary.materials > 0 ? 'measured' : 'not_applicable', 'material');
  stats.textureReferenceCount = metric(materialSummary.textureReferences, materialSummary.textureReferences > 0 ? 'measured' : 'not_applicable', 'reference');
  stats.missingTextureCount = metric(materialSummary.missingTextures, materialSummary.textureReferences > 0 ? 'measured' : 'not_applicable', 'reference');
  stats.unsupportedPrimitiveCount = metric(unsupportedPrimitives, 'measured', 'primitive');
  const applicable = new Set<string>();
  if (geometryAvailable && vertices > 0) applicable.add('Geometry');
  if (topologyAvailable && triangles > 0) applicable.add('Topology');
  if (primitives.length) applicable.add('Normals');
  if (uvApplicable) applicable.add('UV');
  if (materialsApplicable || materialSummary.materials > 0) applicable.add('Materials');
  if (materialSummary.textureReferences > 0) applicable.add('Textures');
  report.findings = serializeFindings(findings);
  report.status = 'completed';
  report.completedAt = new Date().toISOString();
  report.summary = scoreSummary(report.findings, applicable, partial || unsupportedPrimitives > 0);
  options.onProgress?.(100, 'Kalite analizi tamamlandı');
  const endHash = createHash('sha256').update(bytes).digest('hex');
  if (endHash !== report.sourceHash) throw new AnalysisError('SOURCE_CHANGED_DURING_ANALYSIS', 'FileIntegrity');
  const outputBytes = Buffer.byteLength(JSON.stringify(report), 'utf8');
  if (outputBytes > QUALITY_LIMITS.maxResultBytes) throw new AnalysisError('FILE_LIMIT_EXCEEDED', 'FileIntegrity');
  return report;
}

export async function analyzeGlb(bytes: Buffer, context: QualityAnalysisContext, options: QualityAnalysisOptions = {}): Promise<QualityAnalysis> {
  if (!UUID.test(context.analysisId) || !UUID.test(context.projectScopeId) || !UUID.test(context.assetId) || (context.analysisProfile !== undefined && (typeof context.analysisProfile !== 'string' || context.analysisProfile.length > 64))) throw new Error('Quality analysis context is invalid.');
  if (!Buffer.isBuffer(bytes)) throw new TypeError('GLB input must be a Buffer.');
  for (const limit of [options.parseTimeoutMs, options.analysisTimeoutMs, options.totalTimeoutMs]) if (limit !== undefined && (!Number.isFinite(limit) || limit < 0)) throw new Error('Quality analysis timeout override is invalid.');
  const startedAt = new Date().toISOString();
  const report = baseReport(context, bytes, startedAt);
  try { return await analyze(bytes, context, options, report); }
  catch (error) { return failReport(report, error instanceof AnalysisError ? error : new AnalysisError('FILE_GLB_INVALID_JSON', 'FileIntegrity')); }
}
