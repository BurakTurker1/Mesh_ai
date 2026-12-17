import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

type ViewportStatus = 'idle' | 'loading' | 'loaded' | 'error';
export function Viewport({ modelPath, projectAssetId, loadingMessage, errorMessage, onStatus }: { modelPath?: string; projectAssetId?: string; loadingMessage?: string; errorMessage?: string; onStatus?(status: ViewportStatus): void }) {
  const mount = useRef<HTMLDivElement>(null); const [wire, setWire] = useState(false); const [triangles, setTriangles] = useState('Önizleme modeli'); const [modelStatus, setModelStatus] = useState<'idle' | 'loading' | 'loaded' | 'error'>('idle');
  useEffect(() => { const element = mount.current!; let active = true; const scene = new THREE.Scene(); scene.background = new THREE.Color('#141924'); const camera = new THREE.PerspectiveCamera(45, element.clientWidth / element.clientHeight, .1, 100); camera.position.set(3, 2.5, 4); const renderer = new THREE.WebGLRenderer({antialias:true}); renderer.setPixelRatio(window.devicePixelRatio); renderer.setSize(element.clientWidth, element.clientHeight); element.appendChild(renderer.domElement); scene.add(new THREE.GridHelper(10,20,'#3a4658','#222b38'),new THREE.HemisphereLight('#dce8ff','#1a2330',2.1)); const key=new THREE.DirectionalLight('#fff',2.5); key.position.set(4,6,4); scene.add(key); const placeholder=new THREE.Mesh(new THREE.IcosahedronGeometry(1.15,3),new THREE.MeshStandardMaterial({color:'#5f9cff',roughness:.36,metalness:.18,wireframe:wire})); scene.add(placeholder); let displayed:THREE.Object3D=placeholder;
    const applyWire = (root: THREE.Object3D) => root.traverse(x => { if ((x as THREE.Mesh).isMesh) ((x as THREE.Mesh).material as THREE.MeshStandardMaterial).wireframe = wire; });
    if (loadingMessage) { setModelStatus('loading'); setTriangles(loadingMessage); onStatus?.('loading'); }
    else if (projectAssetId || modelPath) {
      setModelStatus('loading'); setTriangles('Model yükleniyor…');
      onStatus?.('loading');
      (projectAssetId ? window.meshApi.readProjectAsset(projectAssetId) : window.meshApi.readModel(modelPath!)).then(bytes => {
        if (!active) return;
        const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(Object.values(bytes as unknown as Record<string, number>));
        const binary = view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
        new GLTFLoader().parse(binary, '', gltf => {
          if (!active) return;
          scene.remove(placeholder); displayed = gltf.scene;
          const box = new THREE.Box3().setFromObject(displayed); const center = box.getCenter(new THREE.Vector3()); displayed.position.sub(center);
          displayed.scale.setScalar(2.4 / (box.getSize(new THREE.Vector3()).length() || 1)); applyWire(displayed); scene.add(displayed);
          let count = 0; displayed.traverse(x => { if ((x as THREE.Mesh).isMesh) count += ((x as THREE.Mesh).geometry.index?.count ?? (x as THREE.Mesh).geometry.attributes.position.count) / 3; }); setTriangles(`${Math.round(count).toLocaleString('tr-TR')} üçgen`); setModelStatus('loaded'); onStatus?.('loaded');
        }, () => { if (active) { setTriangles('Model önizlemesi yüklenemedi'); setModelStatus('error'); onStatus?.('error'); } });
      }).catch(() => { if (active) { setTriangles('Model dosyası okunamadı'); setModelStatus('error'); onStatus?.('error'); } });
    } else { setTriangles('Önizleme modeli'); setModelStatus(errorMessage ? 'error' : 'idle'); if (errorMessage) onStatus?.('error'); else onStatus?.('idle'); }
    const controls=new OrbitControls(camera,renderer.domElement); controls.enableDamping=true; let frame=0; const render=()=>{frame=requestAnimationFrame(render);controls.update();renderer.render(scene,camera);};render(); const resize=new ResizeObserver(()=>{camera.aspect=element.clientWidth/element.clientHeight;camera.updateProjectionMatrix();renderer.setSize(element.clientWidth,element.clientHeight);});resize.observe(element);return()=>{active=false;cancelAnimationFrame(frame);resize.disconnect();controls.dispose();renderer.dispose();element.replaceChildren();}; },[modelPath,projectAssetId,wire]);
  return <section className="viewport"><div ref={mount} className="canvas"/>{modelStatus === 'loading' && <div className="viewport-message" role="status">{loadingMessage ?? 'Model yükleniyor…'}</div>}{(modelStatus === 'error' || errorMessage) && <div className="viewport-message error" role="alert">{errorMessage ?? 'Model görüntülenemedi. GLB dosyasını yeniden açmayı deneyin.'}</div>}<div className="viewport-toolbar"><span>Perspektif</span><button onClick={()=>setWire(!wire)} className={wire?'active':''}>Tel kafes</button><span>{triangles}</span></div></section>;
}
