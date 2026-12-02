import { describe, expect, it } from 'vitest';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { analyzeGlb, QUALITY_ANALYZER_VERSION, QUALITY_LIMITS, QUALITY_PARSER_VERSION, type QualityAnalysisContext } from '../electron/quality-analysis';
import { buildGlb, closedCube, type PrimitiveFixture } from './quality-fixtures';

const context: QualityAnalysisContext = {
  analysisId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  projectScopeId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  assetId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  analysisProfile: 'default-v1',
};

const triangle: PrimitiveFixture = { positions: [0,0,0, 1,0,0, 0,1,0], indices: [0,1,2] };
const finding = (report: Awaited<ReturnType<typeof analyzeGlb>>, code: string) => report.findings.find((item) => item.code === code);
const analyze = (buffer: Buffer, options: Parameters<typeof analyzeGlb>[2] = {}) => analyzeGlb(buffer, context, options);

describe('GLB quality analysis core', () => {
  it('parses a real GLB fixture and cross-checks primitive counts with Three GLTFLoader', async () => {
    const bytes = buildGlb({ primitives: [closedCube] });
    const report = await analyze(bytes);
    expect(report.status).toBe('completed');
    expect(report.modelStatistics).toMatchObject({
      vertexCount: { value: 8, state: 'measured' }, edgeCount: { value: 18 }, faceCount: { value: 12 }, triangleCount: { value: 12 },
      boundaryEdgeCount: { value: 0 }, nonManifoldEdgeCount: { value: 0 }, connectedComponentCount: { value: 1 }, dimensions: { value: [2,2,2] },
    });
    const parsed = await new Promise<number>((resolve, reject) => new GLTFLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, '', (gltf) => {
      let count = 0; gltf.scene.traverse((object) => { if ((object as { isMesh?: boolean }).isMesh) count += ((object as { geometry: { index?: { count: number }; attributes: { position: { count: number } } } }).geometry.index?.count ?? (object as { geometry: { attributes: { position: { count: number } } } }).geometry.attributes.position.count) / 3; }); resolve(count);
    }, reject));
    expect(parsed).toBe(report.modelStatistics.triangleCount.value);
    expect(report.analyzerVersion).toBe(QUALITY_ANALYZER_VERSION);
    expect(report.parserVersion).toBe(QUALITY_PARSER_VERSION);
  });

  it('counts an open surface, boundaries, and triangle faces separately from unique edges', async () => {
    const open: PrimitiveFixture = { positions: [0,0,0, 1,0,0, 1,1,0, 0,1,0], indices: [0,1,2, 0,2,3] };
    const report = await analyze(buildGlb({ primitives: [open] }));
    expect(report.modelStatistics).toMatchObject({ vertexCount: { value: 4 }, edgeCount: { value: 5 }, faceCount: { value: 2 }, triangleCount: { value: 2 }, boundaryEdgeCount: { value: 4 } });
    expect(finding(report, 'TOPO_BOUNDARY_EDGE')).toMatchObject({ severity: 'warning', affectedElementCount: 4 });
  });

  it('finds degenerate faces and does not infer watertightness from counts', async () => {
    const collinear: PrimitiveFixture = { positions: [0,0,0, 1,0,0, 2,0,0], indices: [0,1,2] };
    const report = await analyze(buildGlb({ primitives: [collinear] }));
    expect(report.modelStatistics.degenerateFaceCount).toMatchObject({ value: 1, state: 'measured' });
    expect(finding(report, 'GEO_DEGENERATE_FACE')).toMatchObject({ severity: 'error', affectedElementCount: 1 });
  });

  it('detects non-manifold edges using face incidence', async () => {
    const nonManifold: PrimitiveFixture = { positions: [0,0,0, 1,0,0, 0,1,0, 0,-1,0, 0,0,1], indices: [0,1,2, 1,0,3, 0,1,4] };
    const report = await analyze(buildGlb({ primitives: [nonManifold] }));
    expect(report.modelStatistics.nonManifoldEdgeCount.value).toBe(1);
    expect(report.modelStatistics.boundaryEdgeCount.value).toBe(6);
    expect(finding(report, 'TOPO_NON_MANIFOLD_EDGE')).toMatchObject({ severity: 'error', affectedElementCount: 1 });
  });

  it('counts disconnected components and keeps informational findings out of score penalties', async () => {
    const disconnected: PrimitiveFixture = { positions: [0,0,0, 1,0,0, 0,1,0, 5,0,0, 6,0,0, 5,1,0], indices: [0,1,2, 3,4,5] };
    const report = await analyze(buildGlb({ primitives: [disconnected] }));
    expect(report.modelStatistics.connectedComponentCount.value).toBe(2);
    expect(finding(report, 'GEO_MULTIPLE_COMPONENTS')).toMatchObject({ severity: 'info', affectedElementCount: 2 });
    expect(report.summary.domainScores.Geometry).toBe(100);
  });

  it('reports missing, non-finite, zero-length, and non-normalized normals distinctly', async () => {
    const absent = await analyze(buildGlb({ primitives: [triangle] }));
    expect(finding(absent, 'NORMAL_MISSING')).toMatchObject({ severity: 'warning', affectedElementCount: 3 });
    expect(absent.modelStatistics.invalidNormalCount.value).toBe(0);
    const normals: PrimitiveFixture = { ...triangle, normals: [0,0,0, Number.NaN,1,0, 2,0,0] };
    const invalid = await analyze(buildGlb({ primitives: [normals] }));
    expect(finding(invalid, 'NORMAL_ZERO_LENGTH')?.affectedElementCount).toBe(1);
    expect(finding(invalid, 'NORMAL_NONFINITE')?.affectedElementCount).toBe(1);
    expect(finding(invalid, 'NORMAL_NOT_NORMALIZED')?.affectedElementCount).toBe(1);
    expect(invalid.modelStatistics.invalidNormalCount.value).toBe(3);
  });

  it('distinguishes absent UVs, invalid UV values, and required UV coverage for textured primitives', async () => {
    const noTexture = await analyze(buildGlb({ primitives: [triangle] }));
    expect(noTexture.modelStatistics.uvInvalidCoordinateCount.state).toBe('not_applicable');
    expect(finding(noTexture, 'UV_MISSING_REQUIRED')).toBeUndefined();
    const missingUv = await analyze(buildGlb({ primitives: [{ ...triangle, material: 0 }], texture: 'embedded-png' }));
    expect(finding(missingUv, 'UV_MISSING_REQUIRED')).toMatchObject({ severity: 'error', affectedElementCount: 1 });
    const invalidUv = await analyze(buildGlb({ primitives: [{ ...triangle, uvs: [0,0, Number.NaN,1, 1,1] }] }));
    expect(finding(invalidUv, 'UV_INVALID_COORDINATE')).toMatchObject({ severity: 'error', affectedElementCount: 1 });
  });

  it('validates embedded texture signatures, reports external texture references without reading paths, and checks material links', async () => {
    const uvTriangle = { ...triangle, uvs: [0,0, 1,0, 0,1], material: 0 };
    const embedded = await analyze(buildGlb({ primitives: [uvTriangle], texture: 'embedded-png' }));
    expect(embedded.status).toBe('completed');
    expect(finding(embedded, 'TEX_IMAGE_DECODE_UNVERIFIED')?.severity).toBe('info');
    expect(embedded.summary.completeness).toBe('partial');
    const external = await analyze(buildGlb({ primitives: [uvTriangle], texture: 'external' }));
    expect(finding(external, 'TEX_EXTERNAL_REFERENCE')).toMatchObject({ severity: 'warning', affectedElementCount: 1 });
    expect(external.summary.completeness).toBe('partial');
    const invalid = await analyze(buildGlb({ primitives: [uvTriangle], texture: 'missing-reference' }));
    expect(finding(invalid, 'TEX_INVALID_REFERENCE')?.severity).toBe('error');
  });

  it('reports valid untextured materials without inventing texture requirements', async () => {
    const report = await analyze(buildGlb({ primitives: [{ ...triangle, material: 0 }], materialOnly: true }));
    expect(report.modelStatistics.materialCount).toMatchObject({ value: 1, state: 'measured' });
    expect(report.findings.some((item) => item.category === 'Materials' || item.category === 'Textures')).toBe(false);
  });

  it('marks texture extension sources unsupported instead of treating their image as missing', async () => {
    const uvTriangle = { ...triangle, uvs: [0,0, 1,0, 0,1], material: 0 };
    const report = await analyze(buildGlb({ primitives: [uvTriangle], texture: 'embedded-png', textureExtension: { KHR_texture_basisu: { source: 0 } } }));
    expect(finding(report, 'TEX_UNSUPPORTED_FEATURE')).toMatchObject({ severity: 'warning' });
    expect(finding(report, 'TEX_INVALID_REFERENCE')).toBeUndefined();
    expect(report.summary.completeness).toBe('partial');
  });

  it('returns controlled failed reports for malformed headers, truncated chunks, malformed JSON, and invalid indices', async () => {
    const invalidHeader = await analyze(Buffer.from('not a glb'));
    expect(invalidHeader.status).toBe('failed'); expect(finding(invalidHeader, 'FILE_GLB_INVALID_HEADER')).toBeTruthy();
    const original = buildGlb({ primitives: [triangle] }); const truncated = Buffer.from(original.subarray(0, original.length - 2)); truncated.writeUInt32LE(truncated.length, 8);
    const short = await analyze(truncated); expect(short.status).toBe('failed'); expect(finding(short, 'FILE_GLB_TRUNCATED')).toBeTruthy();
    const malformedJson = Buffer.from(original); malformedJson[20] = 0xff;
    const invalidJson = await analyze(malformedJson); expect(invalidJson.status).toBe('failed'); expect(finding(invalidJson, 'FILE_GLB_INVALID_JSON')).toBeTruthy();
    const badIndices = await analyze(buildGlb({ primitives: [{ ...triangle, indices: [0,1,9] }] }));
    expect(badIndices.status).toBe('failed'); expect(finding(badIndices, 'FILE_INDEX_OUT_OF_RANGE')).toBeTruthy();
  });

  it('does not award an empty mesh a score or successful geometry state', async () => {
    const report = await analyze(buildGlb());
    expect(report.status).toBe('completed'); expect(report.summary.overallScore).toBeNull();
    expect(report.modelStatistics.dimensions.state).toBe('not_applicable');
    expect(finding(report, 'GEO_EMPTY_MESH')).toMatchObject({ severity: 'error', affectedElementCount: 1 });
  });

  it('rejects repeated scene node references instead of double-counting the same geometry', async () => {
    const report = await analyze(buildGlb({ primitives: [triangle], duplicateRootReference: true }));
    expect(report.status).toBe('failed');
    expect(finding(report, 'FILE_SCENE_INVALID')).toBeTruthy();
  });

  it('enforces vertex and triangle caps from accessor metadata before materializing geometry', async () => {
    const tooManyVertices: PrimitiveFixture = { positions: new Array(500_001 * 3).fill(0) };
    const vertexReport = await analyze(buildGlb({ primitives: [tooManyVertices] }));
    expect(vertexReport.status).toBe('failed'); expect(finding(vertexReport, 'FILE_LIMIT_EXCEEDED')).toBeTruthy();
    const indices = new Array<number>(3 * (QUALITY_LIMITS.triangles + 1));
    for (let i = 0; i < indices.length; i += 3) { indices[i] = 0; indices[i + 1] = 1; indices[i + 2] = 2; }
    const tooManyTriangles: PrimitiveFixture = { positions: triangle.positions, indices };
    const triangleReport = await analyze(buildGlb({ primitives: [tooManyTriangles] }));
    expect(triangleReport.status).toBe('failed'); expect(finding(triangleReport, 'FILE_LIMIT_EXCEEDED')).toBeTruthy();
  }, 30_000);

  it('bounds affected element IDs while preserving the full affected count', async () => {
    const positions: number[] = []; const normals: number[] = [];
    for (let i = 0; i < 30; i += 1) { positions.push(i, i % 2, 0); normals.push(0,0,0); }
    const report = await analyze(buildGlb({ primitives: [{ positions, normals }] }));
    const zeroNormals = finding(report, 'NORMAL_ZERO_LENGTH')!;
    expect(zeroNormals.affectedElementCount).toBe(30);
    expect(zeroNormals.affectedElementIds).toHaveLength(QUALITY_LIMITS.maxAffectedIds);
    expect(Buffer.byteLength(JSON.stringify(report))).toBeLessThan(QUALITY_LIMITS.maxResultBytes);
  });

  it('is deterministic for the same bytes and version tuple and leaves the source file unchanged', async () => {
    const bytes = buildGlb({ primitives: [closedCube] }); const before = Buffer.from(bytes); const first = await analyze(bytes); const second = await analyze(bytes);
    const normalize = (value: typeof first) => ({ ...value, startedAt: '', completedAt: '' });
    expect(normalize(first)).toEqual(normalize(second));
    expect(bytes).toEqual(before);
    expect(first.sourceHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('reports parse/analysis timeout and cancellation as non-success states', async () => {
    const bytes = buildGlb({ primitives: [triangle] });
    const parseTimeout = await analyze(bytes, { parseTimeoutMs: 0 });
    expect(parseTimeout.status).toBe('failed'); expect(finding(parseTimeout, 'PARSE_TIMEOUT')).toBeTruthy();
    const analysisTimeout = await analyze(bytes, { analysisTimeoutMs: 0 });
    expect(analysisTimeout.status).toBe('failed'); expect(finding(analysisTimeout, 'ANALYSIS_TIMEOUT')).toBeTruthy();
    const controller = new AbortController(); controller.abort();
    const cancelled = await analyze(bytes, { signal: controller.signal });
    expect(cancelled.status).toBe('cancelled'); expect(finding(cancelled, 'ANALYSIS_CANCELLED')).toBeTruthy();
  });

  it('detects source buffer mutation during cooperative analysis and preserves the original hash', async () => {
    const bytes = buildGlb({ primitives: [closedCube] }); const expectedHash = (await analyze(bytes)).sourceHash;
    const pending = analyze(bytes); bytes[4] ^= 1;
    const changed = await pending;
    expect(changed.status).toBe('failed'); expect(changed.sourceHash).toBe(expectedHash);
  });
});
