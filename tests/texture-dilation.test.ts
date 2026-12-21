import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const python = path.join(process.cwd(), 'runtime', 'uv', 'Scripts', 'python.exe');

describe('texture dilation memory optimization', () => {
  it.skipIf(!fs.existsSync(python))('matches the prior Euclidean SciPy dilation pixel-for-pixel at supported atlas sizes', () => {
    const script = String.raw`
import importlib.util, numpy as np, sys
from scipy.ndimage import distance_transform_edt
spec=importlib.util.spec_from_file_location('uv_worker','scripts/uv-mapping-worker.py')
module=importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
for size in (512,1024,2048):
 mask=np.zeros((size,size),dtype=bool); y,x=np.ogrid[:size,:size]
 mask[((x-size//4)**2+(y-size//4)**2<(size//10)**2)|((x-3*size//4)**2+(y-2*size//3)**2<(size//8)**2)]=True
 original=np.zeros((size,size,4),dtype=np.uint8)
 original[mask,0]=(x.repeat(size,0)[mask]%251).astype(np.uint8)
 original[mask,1]=(y.repeat(size,1)[mask]%239).astype(np.uint8)
 original[mask,2]=173; original[mask,3]=((x.repeat(size,0)[mask]%127)+64).astype(np.uint8)
 legacy=original.copy(); distances,nearest=distance_transform_edt(~mask,return_distances=True,return_indices=True)
 dilated=(~mask)&(distances<=max(2,int(np.ceil(size*.005))))
 legacy[dilated]=legacy[nearest[0][dilated],nearest[1][dilated]]
 optimized=original.copy(); module.dilate_texture(optimized,mask,max(2,int(np.ceil(size*.005))))
 assert np.array_equal(legacy,optimized), f'pixel mismatch at {size}'
 assert np.array_equal(legacy[mask],original[mask]), f'covered texels changed at {size}'
 print(f'{size}: exact RGBA match; padding pixels={int(dilated.sum())}')
`;
    const result = spawnSync(python, ['-c', script], { cwd: process.cwd(), encoding: 'utf8', timeout: 60_000, windowsHide: true });
    expect(result.error?.message ?? '').toBe('');
    expect(result.status, `${result.stderr}\n${result.stdout}`).toBe(0);
    expect(result.stdout).toContain('512: exact RGBA match');
    expect(result.stdout).toContain('1024: exact RGBA match');
    expect(result.stdout).toContain('2048: exact RGBA match');
  }, 70_000);
});
