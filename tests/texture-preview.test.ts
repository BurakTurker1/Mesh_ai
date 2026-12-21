import { describe, expect, it } from 'vitest';
import { generatedTexturePath, validatePreviewPng } from '../electron/texture-preview';

function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width); view.setUint32(20, height);
  return bytes;
}

describe('generated texture preview boundary', () => {
  it('selects only map paths matching the completed worker type and role', () => {
    const base = { bake: { texturePath: 'generated/base.png' } };
    const pbr = { pbr: { metallicRoughnessPath: 'generated/mr.png', normalPath: 'generated/normal.png' } };
    expect(generatedTexturePath('texture-bake', base, 'base-color')).toBe('generated/base.png');
    expect(generatedTexturePath('pbr-map-generation', pbr, 'metallic-roughness')).toBe('generated/mr.png');
    expect(generatedTexturePath('pbr-map-generation', pbr, 'normal')).toBe('generated/normal.png');
    expect(generatedTexturePath('pbr-map-generation', pbr, 'base-color')).toBeUndefined();
    expect(generatedTexturePath('texture-bake', base, 'normal')).toBeUndefined();
    expect(generatedTexturePath('geometry-generation', pbr, 'normal')).toBeUndefined();
  });

  it.each([512, 1024, 2048])('accepts square %s PNG dimensions', (resolution) => {
    expect(validatePreviewPng(pngHeader(resolution, resolution))).toEqual({ width: resolution, height: resolution });
  });

  it('rejects malformed signatures and unsupported or non-square dimensions', () => {
    const badSignature = pngHeader(512, 512); badSignature[0] = 0;
    expect(() => validatePreviewPng(badSignature)).toThrow('PNG');
    expect(() => validatePreviewPng(pngHeader(4096, 4096))).toThrow('çözünürlüğü');
    expect(() => validatePreviewPng(pngHeader(1024, 512))).toThrow('çözünürlüğü');
  });
});
