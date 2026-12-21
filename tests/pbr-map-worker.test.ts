import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkerManager } from '../electron/worker-manager';
import { removeTemporaryFiles } from '../electron/temporary-files';

const python = path.join(process.cwd(), 'runtime', 'uv', 'Scripts', 'python.exe');
const pbrWorker = path.join(process.cwd(), 'scripts', 'pbr-map-worker.py');
const baseWorker = path.join(process.cwd(), 'scripts', 'texture-bake-worker.py');
const folders: string[] = [];
class TestFileReader {
  result: string | ArrayBuffer | null = null;
  onloadend: ((event: ProgressEvent<FileReader>) => void) | null = null;
  readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then((value) => { this.result = value; this.onloadend?.({} as ProgressEvent<FileReader>); }); }
  readAsDataURL(blob: Blob) { void blob.arrayBuffer().then((value) => { this.result = `data:${blob.type};base64,${Buffer.from(value).toString('base64')}`; this.onloadend?.({} as ProgressEvent<FileReader>); }); }
}
afterEach(() => { const root = path.resolve(process.cwd(), 'runtime', 'uv'); for (const folder of folders) { const target = path.resolve(folder); if (!target.startsWith(`${root}${path.sep}`)) throw new Error('Cleanup path escaped runtime/uv.'); fs.rmSync(target, { recursive: true, force: true }); } folders.length = 0; vi.unstubAllGlobals(); });

async function fixture(): Promise<Uint8Array> {
  vi.stubGlobal('FileReader', TestFileReader as unknown as typeof FileReader);
  const root = new THREE.Group(); root.name = 'pbr-root'; root.position.set(2, -1, 3); root.rotation.set(.2, -.3, .1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0,0,0, 1,0,0, 0,1,0, 0,0,0, 1,0,0, 1,1,0], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0,0,1, .6,0,.8, 0,.6,.8, -.6,0,.8, 0,-.6,.8, .6,.6,.52915026], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([.05,.05, .45,.05, .05,.45, .55,.55, .95,.55, .95,.95], 2));
  g.setIndex([0,1,2,3,4,5]); g.addGroup(0,3,0); g.addGroup(3,3,1);
  const mats = [new THREE.MeshStandardMaterial({ name:'mat-lowmetal', roughness:.25, metalness:.8 }), new THREE.MeshStandardMaterial({ name:'mat-highrough', roughness:.75, metalness:.1 })];
  const mesh = new THREE.Mesh(g,mats); mesh.name='multi-material'; root.add(mesh);
  const extraGeo = new THREE.BufferGeometry(); extraGeo.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3)); extraGeo.setAttribute('normal',new THREE.Float32BufferAttribute([0,0,1,0,0,1,0,0,1],3)); extraGeo.setAttribute('uv',new THREE.Float32BufferAttribute([.55,.05,.95,.05,.55,.45],2)); extraGeo.setIndex([0,1,2]); extraGeo.computeVertexNormals();
  const extra = new THREE.Mesh(extraGeo,new THREE.MeshStandardMaterial({ name:'mat-third',roughness:.5,metalness:.35 })); extra.name='extra'; root.add(extra);
  return new Uint8Array(await new GLTFExporter().parseAsync(root,{binary:true}) as ArrayBuffer);
}

function run(script: string, args: string[], timeout=90_000) { return spawnSync(python,[script,...args],{cwd:process.cwd(),encoding:'utf8',timeout,windowsHide:true}); }
function tempFolder(prefix: string) { const folder=path.join(process.cwd(),'runtime','uv',`${prefix}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`);fs.mkdirSync(folder,{recursive:true});folders.push(folder);return folder; }
async function load(bytes: Buffer): Promise<THREE.Object3D> { vi.stubGlobal('self',globalThis);vi.stubGlobal('createImageBitmap',async()=>({width:512,height:512,close(){}}));return new Promise((resolve,reject)=>new GLTFLoader().parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'',gltf=>resolve(gltf.scene),reject)); }
function editGlbJson(source: Uint8Array, transform: (json: Record<string, any>) => void): Buffer {
  const bytes=Buffer.from(source), jsonLength=bytes.readUInt32LE(12), json=JSON.parse(bytes.subarray(20,20+jsonLength).toString('utf8')) as Record<string,any>;
  transform(json);let encoded=Buffer.from(JSON.stringify(json));const padding=(4-encoded.length%4)%4;if(padding)encoded=Buffer.concat([encoded,Buffer.alloc(padding,0x20)]);
  const rest=bytes.subarray(20+jsonLength),header=Buffer.from(bytes.subarray(0,12));header.writeUInt32LE(12+8+encoded.length+rest.length,8);const chunk=Buffer.alloc(8);chunk.writeUInt32LE(encoded.length,0);chunk.writeUInt32LE(0x4e4f534a,4);return Buffer.concat([header,chunk,encoded,rest]);
}

describe('PBR texture map worker',()=>{
  it.skipIf(!fs.existsSync(python))('packs material factors into MR G/B and adds tangent-space normal maps alongside Base Color at all sizes',async()=>{
    const source=await fixture(),folder=tempFolder('pbr-map');const input=path.join(folder,'input.glb');fs.writeFileSync(input,source);
    const baseGlb=path.join(folder,'base-color.glb'),basePng=path.join(folder,'base-color.png');
    const base=run(baseWorker,[input,baseGlb,basePng,'--job-id','9f881ec4-3c28-42cc-b783-c28838a868c3','--resolution','512']);expect(base.status,base.stderr).toBe(0);
    const originalScene=await load(fs.readFileSync(baseGlb));const originalMeshes:THREE.Mesh[]=[];originalScene.traverse(o=>{if((o as THREE.Mesh).isMesh)originalMeshes.push(o as THREE.Mesh);});
    const original=originalMeshes.map(m=>({p:Array.from(m.geometry.getAttribute('position').array),n:Array.from(m.geometry.getAttribute('normal').array),uv:Array.from(m.geometry.getAttribute('uv').array)}));
    for(const resolution of [512,1024,2048]){
      const glb=path.join(folder,`pbr-${resolution}.glb`),mr=path.join(folder,`mr-${resolution}.png`),normal=path.join(folder,`normal-${resolution}.png`);
      const result=run(pbrWorker,[baseGlb,glb,mr,normal,'--job-id','9f881ec4-3c42-42cc-b783-c28838a868c3','--resolution',String(resolution),'--padding','4']);expect(result.status,`${result.stderr}\n${result.stdout}`).toBe(0);
      const completed=result.stdout.split(/\r?\n/).map(line=>{try{return JSON.parse(line)}catch{return null}}).find(message=>message?.type==='completed');
      expect(completed.result.resolution).toBe(resolution);expect(completed.result.peakWorkingSetBytes).toBeGreaterThan(0);expect(completed.result.elapsedMs).toBeGreaterThanOrEqual(0);
      const pythonCheck=run('-c',[`from PIL import Image; import sys; mr=Image.open(sys.argv[1]).convert('RGBA'); n=Image.open(sys.argv[2]).convert('RGBA'); s=int(sys.argv[3]); assert mr.size==(s,)*2 and n.size==mr.size; px=mr.getpixel((s//4,3*s//4)); assert px[0]==0 and px[1] in (63,64) and px[2] in (204,205) and px[3]==255; px2=mr.getpixel((4*s//5,3*s//10)); assert px2[1] in (191,192) and px2[2] in (25,26); q=n.getpixel((s//4,3*s//4)); assert 127<=q[0]<=128 and 127<=q[1]<=128 and q[2]>=254; print(sum(1 for p in mr.getdata() if p[1]!=255 or p[2]!=0))`,mr,normal,String(resolution)]);
      expect(pythonCheck.status,pythonCheck.stderr).toBe(0);expect(Number(pythonCheck.stdout.trim())).toBeGreaterThan(completed.result.coveredTexelCount);
      const output=await load(fs.readFileSync(glb));const meshes:THREE.Mesh[]=[];output.traverse(o=>{if((o as THREE.Mesh).isMesh)meshes.push(o as THREE.Mesh);});expect(meshes.length).toBe(originalMeshes.length);
      const materials=meshes.flatMap(m=>Array.isArray(m.material)?m.material:[m.material]) as THREE.MeshStandardMaterial[];
      expect(materials.length).toBeGreaterThanOrEqual(3);expect(materials.every(m=>m.map&&m.metalnessMap&&m.roughnessMap&&m.normalMap)).toBe(true);expect(materials.every(m=>m.metalnessMap?.colorSpace===THREE.NoColorSpace&&m.roughnessMap?.colorSpace===THREE.NoColorSpace&&m.normalMap?.colorSpace===THREE.NoColorSpace)).toBe(true);
      for(const [i,m] of meshes.entries()){expect(Array.from(m.geometry.getAttribute('position').array)).toEqual(original[i].p);expect(Array.from(m.geometry.getAttribute('normal').array)).toEqual(original[i].n);expect(Array.from(m.geometry.getAttribute('uv').array)).toEqual(original[i].uv);}
      let group:THREE.Object3D|undefined;output.traverse(o=>{if(o.name==='pbr-root')group=o;});expect(group?.position.toArray()).toEqual([2,-1,3]);expect(group?.rotation.x).toBeCloseTo(.2,6);expect(group?.rotation.y).toBeCloseTo(-.3,6);expect(group?.rotation.z).toBeCloseTo(.1,6);
      expect(fs.readFileSync(input).equals(Buffer.from(source))).toBe(true);
    }
  },90_000);

  it.skipIf(!fs.existsSync(python))('rejects missing normals, missing UV, and pre-existing PBR maps without partial files',async()=>{
    const source=await fixture(),folder=tempFolder('pbr-invalid');
    const cases=[
      {name:'missing-normal',code:'NORMALS_MISSING',mutate:(json:Record<string,any>)=>{nextPrimitive(json).attributes.NORMAL=undefined;}},
      {name:'missing-uv',code:'INVALID_UV',mutate:(json:Record<string,any>)=>{nextPrimitive(json).attributes.TEXCOORD_0=undefined;}},
      {name:'existing-mr',code:'EXISTING_PBR_TEXTURE_UNSUPPORTED',mutate:(json:Record<string,any>)=>{nextPrimitive(json).material=0;json.materials[0].pbrMetallicRoughness.metallicRoughnessTexture={index:0};}},
      {name:'existing-normal',code:'EXISTING_PBR_TEXTURE_UNSUPPORTED',mutate:(json:Record<string,any>)=>{nextPrimitive(json).material=0;json.materials[0].normalTexture={index:0};}},
    ];
    function nextPrimitive(json:Record<string,any>){return json.meshes.flatMap((mesh:any)=>mesh.primitives).find((primitive:any)=>primitive.attributes.NORMAL!==undefined);}
    for(const item of cases){const input=path.join(folder,`${item.name}.glb`),glb=path.join(folder,`${item.name}-out.glb`),mr=path.join(folder,`${item.name}-mr.png`),normal=path.join(folder,`${item.name}-normal.png`);fs.writeFileSync(input,editGlbJson(source,item.mutate));const failed=run(pbrWorker,[input,glb,mr,normal,'--job-id','9f881ec4-3c42-42cc-b783-c28838a868c3','--resolution','512']);expect(failed.status,failed.stderr).not.toBe(0);expect(failed.stdout).toContain(item.code);expect(fs.existsSync(glb)).toBe(false);expect(fs.existsSync(mr)).toBe(false);expect(fs.existsSync(normal)).toBe(false);}
  },90_000);

  it.skipIf(!fs.existsSync(python))('cancels a PBR worker and cleans its temporary outputs',async()=>{
    const source=await fixture(),folder=tempFolder('pbr-cancel'),input=path.join(folder,'input.glb'),glb=path.join(folder,'out.tmp.glb'),mr=path.join(folder,'mr.tmp.png'),normal=path.join(folder,'normal.tmp.png');fs.writeFileSync(input,source);
    const controller=new AbortController();let progress=false;
    const pending=new WorkerManager().run(python,{jobId:'9f881ec4-3c42-42cc-b783-c28838a868c3',args:[pbrWorker,input,glb,mr,normal,'--job-id','9f881ec4-3c42-42cc-b783-c28838a868c3','--resolution','2048'],cwd:process.cwd(),timeoutMs:90_000,signal:controller.signal,onWorker:()=>undefined,onMessage:message=>{if(message.type==='progress'&&!progress){progress=true;controller.abort();}}});
    await expect(pending).rejects.toMatchObject({name:'AbortError'});expect(progress).toBe(true);for(const file of [glb,mr,normal])fs.writeFileSync(file,'partial');removeTemporaryFiles([glb,mr,normal]);expect([glb,mr,normal].some(file=>fs.existsSync(file))).toBe(false);
  },90_000);
});
