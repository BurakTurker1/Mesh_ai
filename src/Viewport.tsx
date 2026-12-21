import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { exportEditedModelGlb } from './model-export';
import { applyTransform, applyUniformScaleFromAxis, applyWireframe, clearEditableModelRoot, createEditableModelRoot, disposeObjectResources, frameCameraOnObject, isValidTransform, observeViewportResize, radiansToDegrees, readTransform, replaceImportedModel, resetEditableTransform, startViewportAnimation, updateTransformValue, type Axis, type EditableTransform, type TransformComponent, type TransformMode } from './model-scene';
import { applyModelMaterialOverrides, applyModelMaterialValue, inspectModelMaterials, type ModelMaterialInventory } from './model-materials';
import { getTransformHistoryShortcut, TransformHistory } from './transform-history';
import type { ModelEdit, ModelMaterialOverride } from './types';

type ViewportStatus = 'idle' | 'loading' | 'loaded' | 'error';
type ViewportRuntime = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  transformControls: TransformControls;
  modelRoot: THREE.Group;
  placeholder: THREE.Mesh;
  lights: THREE.Light[];
};

const identityTransform: EditableTransform = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };

function modelEditSignature(source: string | undefined, edit: ModelEdit | undefined): string {
  return `${source ?? ''}|${source && edit?.source === source ? JSON.stringify({ transform: edit.transform, materials: edit.materials ?? [] }) : ''}`;
}

export function Viewport({ modelPath, projectAssetId, editSource, editSessionId, modelEdit, onEditChange, onExportModel, loadingMessage, errorMessage, onStatus, editable = true, previewLighting = 1 }: { modelPath?: string; projectAssetId?: string; editSource?: string; editSessionId?: string; modelEdit?: ModelEdit; onEditChange?(edit: ModelEdit): void; onExportModel?(bytes: Uint8Array): Promise<string | null>; loadingMessage?: string; errorMessage?: string; onStatus?(status: ViewportStatus): void; editable?: boolean; previewLighting?: number }) {
  const mount = useRef<HTMLDivElement>(null);
  const runtime = useRef<ViewportRuntime | null>(null);
  const statusCallback = useRef(onStatus);
  const [wire, setWire] = useState(false);
  const wireState = useRef(wire);
  const [triangles, setTriangles] = useState('Önizleme modeli');
  const [modelStatus, setModelStatus] = useState<ViewportStatus>('idle');
  const [transform, setTransform] = useState<EditableTransform>(identityTransform);
  const [materialInventory, setMaterialInventory] = useState<ModelMaterialInventory>({ materials: [], unassignedMeshCount: 0 });
  const [selectedMaterialId, setSelectedMaterialId] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState('');
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [transformMode, setTransformMode] = useState<TransformMode>('translate');
  const [uniformScale, setUniformScale] = useState(true);
  const history = useRef(new TransformHistory(identityTransform));
  const [historyState, setHistoryState] = useState(() => history.current.getState());
  const sourceKey = editSource ?? projectAssetId ?? modelPath;
  const historyIdentity = `${editSessionId ?? ''}|${sourceKey ?? ''}`;
  const sourceKeyRef = useRef(sourceKey);
  const historyIdentityRef = useRef(historyIdentity);
  const loadedIdentity = useRef('');
  const modelStatusRef = useRef(modelStatus);
  const modelEditRef = useRef(modelEdit);
  const transformCallback = useRef(onEditChange);
  const appliedEditSignature = useRef('');
  const editableRef = useRef(editable);
  const modeRef = useRef(transformMode);
  const uniformScaleRef = useRef(uniformScale);
  const transformChanged = useRef<(value: EditableTransform) => void>(() => undefined);
  const dragStart = useRef<EditableTransform | null>(null);
  const lastValidTransform = useRef<EditableTransform>(identityTransform);
  statusCallback.current = onStatus;
  wireState.current = wire;
  editableRef.current = editable;
  sourceKeyRef.current = sourceKey;
  historyIdentityRef.current = historyIdentity;
  modelStatusRef.current = modelStatus;
  modelEditRef.current = modelEdit;
  transformCallback.current = onEditChange;
  modeRef.current = transformMode;
  uniformScaleRef.current = uniformScale;
  transformChanged.current = (value) => { setTransform(value); setDraftValues({}); };

  useEffect(() => {
    const element = mount.current;
    if (!element) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#141924');
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(3, 2.5, 4);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(element.clientWidth, element.clientHeight);
    element.appendChild(renderer.domElement);

    const grid = new THREE.GridHelper(10, 20, '#3a4658', '#222b38');
    const hemisphere = new THREE.HemisphereLight('#dce8ff', '#1a2330', 2.1);
    const key = new THREE.DirectionalLight('#fff', 2.5);
    key.position.set(4, 6, 4);
    scene.add(grid, hemisphere, key);

    const placeholder = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.15, 3),
      new THREE.MeshStandardMaterial({ color: '#5f9cff', roughness: 0.36, metalness: 0.18 }),
    );
    scene.add(placeholder);

    const modelRoot = createEditableModelRoot();
    scene.add(modelRoot);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    const transformControls = new TransformControls(camera, renderer.domElement);
    scene.add(transformControls.getHelper());
    const onDraggingChanged = (event: { value: unknown }) => { controls.enabled = !Boolean(event.value); };
    const onMouseDown = () => { dragStart.current = readTransform(modelRoot); lastValidTransform.current = dragStart.current; };
    const onMouseUp = () => {
      const start = dragStart.current;
      dragStart.current = null;
      if (!start) return;
      const next = readTransform(modelRoot);
      if (!isValidTransform(next) || !history.current.commit(next)) return;
      const state = history.current.getState();
      setHistoryState(state);
      transformChanged.current(next);
      const source = sourceKeyRef.current;
      if (source) {
        const previous = modelEditRef.current?.source === source ? modelEditRef.current : undefined;
        const edit: ModelEdit = { source, transform: next, ...(previous?.materials ? { materials: previous.materials } : {}) };
        appliedEditSignature.current = modelEditSignature(source, edit);
        transformCallback.current?.(edit);
      }
    };
    const onObjectChange = () => {
      if (uniformScaleRef.current && modeRef.current === 'scale' && dragStart.current) {
        applyUniformScaleFromAxis(modelRoot, dragStart.current, transformControls.axis === 'X' || transformControls.axis === 'Y' || transformControls.axis === 'Z' ? transformControls.axis : null);
      }
      const currentTransform = readTransform(modelRoot);
      if (isValidTransform(currentTransform)) lastValidTransform.current = currentTransform;
      else applyTransform(modelRoot, lastValidTransform.current);
      transformChanged.current(isValidTransform(currentTransform) ? currentTransform : lastValidTransform.current);
    };
    transformControls.addEventListener('dragging-changed', onDraggingChanged);
    transformControls.addEventListener('mouseDown', onMouseDown);
    transformControls.addEventListener('mouseUp', onMouseUp);
    transformControls.addEventListener('objectChange', onObjectChange);
    runtime.current = { scene, camera, renderer, controls, transformControls, modelRoot, placeholder, lights: [hemisphere, key] };

    let disposed = false;
    const stopAnimation = startViewportAnimation(() => {
      controls.update();
      renderer.render(scene, camera);
    });
    const resize = () => {
      if (disposed) return;
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (width <= 0 || height <= 0) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };
    const stopResizeObserver = observeViewportResize(element, resize);
    resize();

    return () => {
      disposed = true;
      stopAnimation();
      stopResizeObserver();
      controls.dispose();
      transformControls.detach();
      transformControls.removeEventListener('dragging-changed', onDraggingChanged);
      transformControls.removeEventListener('mouseDown', onMouseDown);
      transformControls.removeEventListener('mouseUp', onMouseUp);
      transformControls.removeEventListener('objectChange', onObjectChange);
      transformControls.dispose();
      disposeObjectResources(scene);
      scene.clear();
      renderer.dispose();
      if (runtime.current?.renderer === renderer) runtime.current = null;
      element.replaceChildren();
    };
  }, []);

  useEffect(() => {
    const lights = runtime.current?.lights ?? [];
    lights.forEach((light, index) => { light.intensity = (index === 0 ? 2.1 : 2.5) * Math.max(0.1, Math.min(2.5, previewLighting)); });
  }, [previewLighting]);

  useEffect(() => {
    const current = runtime.current;
    if (!current) return;

    const identity = historyIdentityRef.current;
    if (!loadingMessage && !errorMessage && modelStatusRef.current === 'loaded' && loadedIdentity.current === identity) return;
    loadedIdentity.current = '';

    let active = true;
    const { modelRoot, placeholder, camera, controls, transformControls } = current;
    transformControls.detach();
    clearEditableModelRoot(modelRoot);
    history.current.reset(identityTransform);
    setHistoryState(history.current.getState());
    lastValidTransform.current = identityTransform;
    transformChanged.current(identityTransform);
    setMaterialInventory({ materials: [], unassignedMeshCount: 0 });
    setSelectedMaterialId('');
    placeholder.visible = true;

    const setStatus = (status: ViewportStatus, message: string) => {
      if (!active) return;
      setModelStatus(status);
      setTriangles(message);
      statusCallback.current?.(status);
    };

    if (loadingMessage) {
      setStatus('loading', loadingMessage);
    } else if (errorMessage) {
      setStatus('error', 'Model yüklenemedi');
    } else if (projectAssetId || modelPath) {
      setStatus('loading', 'Model yükleniyor…');
      const read = projectAssetId
        ? window.meshApi.readProjectAsset(projectAssetId)
        : window.meshApi.readModel(modelPath!);
      void read.then((bytes) => {
        const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(Object.values(bytes as unknown as Record<string, number>));
        const binary = view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
        return new Promise<THREE.Object3D>((resolve, reject) => {
          new GLTFLoader().parse(binary, '', (gltf) => resolve(gltf.scene), reject);
        });
      }).then((imported) => {
        if (!active) {
          disposeObjectResources(imported);
          return;
        }

        replaceImportedModel(modelRoot, imported);
        const source = sourceKeyRef.current;
        const savedEdit = modelEditRef.current;
        const restored = source && savedEdit && savedEdit.source === source ? savedEdit.transform : identityTransform;
        applyTransform(modelRoot, restored);
        const inventory = inspectModelMaterials(modelRoot);
        const savedMaterials = source && savedEdit?.source === source ? savedEdit.materials : undefined;
        if (savedMaterials?.length) applyModelMaterialOverrides(inventory, savedMaterials);
        setMaterialInventory(inventory);
        setSelectedMaterialId(inventory.materials[0]?.id ?? '');
        history.current.reset(restored);
        setHistoryState(history.current.getState());
        lastValidTransform.current = restored;
        appliedEditSignature.current = modelEditSignature(source, savedEdit);
        transformChanged.current(restored);
        applyWireframe(modelRoot, wireState.current);
        const framed = frameCameraOnObject(camera, controls.target, modelRoot);
        if (!framed) {
          clearEditableModelRoot(modelRoot);
          placeholder.visible = true;
          setStatus('error', 'Model geometrisi boş veya kadrajlanamıyor');
          return;
        }
        loadedIdentity.current = identity;
        placeholder.visible = false;
        if (editableRef.current) transformControls.attach(modelRoot);
        controls.update();

        let faceCount = 0;
        modelRoot.traverse((object) => {
          const mesh = object as THREE.Mesh;
          if (!mesh.isMesh || !mesh.geometry?.attributes.position) return;
          faceCount += (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3;
        });
        setStatus('loaded', `${Math.round(faceCount).toLocaleString('tr-TR')} üçgen`);
      }).catch(() => {
        if (!active) return;
        clearEditableModelRoot(modelRoot);
        placeholder.visible = true;
        setStatus('error', 'Model önizlemesi yüklenemedi');
      });
    } else {
      setStatus('idle', 'Önizleme modeli');
      controls.target.set(0, 0, 0);
      camera.position.set(3, 2.5, 4);
      camera.near = 0.1;
      camera.far = 100;
      camera.updateProjectionMatrix();
      controls.update();
    }

    return () => { active = false; };
  }, [modelPath, projectAssetId, editSessionId, loadingMessage, errorMessage]);

  useEffect(() => {
    const current = runtime.current;
    if (!current || !editable || modelStatus !== 'loaded') return;
    const source = sourceKeyRef.current;
    const savedEdit = modelEditRef.current;
    const signature = modelEditSignature(source, savedEdit);
    if (signature === appliedEditSignature.current) return;
    const restored = source && savedEdit && savedEdit.source === source ? savedEdit.transform : identityTransform;
    if (!applyTransform(current.modelRoot, restored)) return;
    applyModelMaterialOverrides(materialInventory, source && savedEdit?.source === source ? savedEdit.materials : undefined);
    setMaterialInventory({ ...materialInventory, materials: [...materialInventory.materials] });
    history.current.reset(restored);
    setHistoryState(history.current.getState());
    appliedEditSignature.current = signature;
    lastValidTransform.current = restored;
    transformChanged.current(restored);
  }, [editable, modelEdit, modelStatus, sourceKey, materialInventory]);

  useEffect(() => {
    const current = runtime.current;
    if (!current) return;
    current.transformControls.setMode(transformMode);
  }, [transformMode]);

  useEffect(() => {
    const current = runtime.current;
    if (!current) return;
    if (editable && modelStatus === 'loaded') current.transformControls.attach(current.modelRoot);
    else current.transformControls.detach();
  }, [editable, modelStatus]);

  useEffect(() => {
    if (runtime.current) applyWireframe(runtime.current.modelRoot, wire);
  }, [wire]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const current = runtime.current;
      if (!editableRef.current || modelStatus !== 'loaded' || !current) return;
      const action = getTransformHistoryShortcut({ ...event, target: event.target instanceof HTMLElement ? event.target : null });
      if (action === 'undo' && history.current.getState().canUndo) {
        event.preventDefault(); undoEdit();
      } else if (action === 'redo' && history.current.getState().canRedo) {
        event.preventDefault(); redoEdit();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modelStatus]);

  const publishModelEdit = (edit: ModelEdit) => {
    appliedEditSignature.current = modelEditSignature(edit.source, edit);
    transformCallback.current?.(edit);
  };

  const publishTransform = (next: EditableTransform) => {
    setTransform(next);
    setDraftValues({});
    const source = sourceKeyRef.current;
    if (source) {
      const previous = modelEditRef.current?.source === source ? modelEditRef.current : undefined;
      publishModelEdit({ source, transform: next, ...(previous?.materials ? { materials: previous.materials } : {}) });
    }
  };

  const persistMaterialValue = (value: ModelMaterialOverride) => {
    const source = sourceKeyRef.current;
    if (!source) return;
    const previous = modelEditRef.current?.source === source ? modelEditRef.current : undefined;
    const overrides = new Map((previous?.materials ?? []).map((entry) => [entry.materialId, entry]));
    overrides.set(value.materialId, { ...value });
    publishModelEdit({ source, transform: runtime.current ? readTransform(runtime.current.modelRoot) : transform, materials: [...overrides.values()] });
  };

  const applyMaterialValue = (materialId: string, value: ModelMaterialOverride, persist: boolean) => {
    const binding = materialInventory.materials.find((entry) => entry.id === materialId);
    if (!binding || !applyModelMaterialValue(binding, value)) return false;
    setMaterialInventory({ ...materialInventory, materials: [...materialInventory.materials] });
    if (persist) persistMaterialValue(value);
    return true;
  };

  function applyHistoryAction(action: NonNullable<ReturnType<TransformHistory['undo']>>) {
    const current = runtime.current;
    if (!current) return;
    if (action.type === 'transform') {
      if (!applyTransform(current.modelRoot, action.transform)) return;
      lastValidTransform.current = action.transform;
      publishTransform(action.transform);
    } else if (!applyMaterialValue(action.materialId, action.value, true)) return;
    setHistoryState(history.current.getState());
  }

  function undoEdit() { const action = history.current.undo(); if (action) applyHistoryAction(action); }
  function redoEdit() { const action = history.current.redo(); if (action) applyHistoryAction(action); }

  const editMaterial = (field: keyof Omit<ModelMaterialOverride, 'materialId'>, raw: string) => {
    const binding = materialInventory.materials.find((entry) => entry.id === selectedMaterialId);
    const before = binding?.values;
    if (!binding || !binding.supported || !before) return;
    const numeric = field === 'name' || field === 'baseColor' ? undefined : Number(raw);
    const after: ModelMaterialOverride = {
      ...before,
      [field]: field === 'name' ? raw.slice(0, 128) : field === 'baseColor' ? raw : numeric,
    } as ModelMaterialOverride;
    if (after.name === before.name && after.baseColor.toLowerCase() === before.baseColor.toLowerCase() && after.roughness === before.roughness && after.metalness === before.metalness && after.opacity === before.opacity) return;
    if (!applyModelMaterialValue(binding, after)) return;
    if (history.current.commitMaterial(before, after)) setHistoryState(history.current.getState());
    setMaterialInventory({ ...materialInventory, materials: [...materialInventory.materials] });
    persistMaterialValue(after);
  };

  const applyNumericValue = (component: TransformComponent, axis: Axis, raw: string) => {
    if (!raw.trim()) return;
    const value = Number(raw);
    const current = runtime.current;
    const key = `${component}-${axis}`;
    setDraftValues({ [key]: raw });
    if (!current || !Number.isFinite(value)) return;
    if (!updateTransformValue(current.modelRoot, component, axis, value, component === 'scale' && uniformScale)) return;
    const next = readTransform(current.modelRoot);
    if (history.current.commit(next)) {
      setHistoryState(history.current.getState());
      publishTransform(next);
    } else transformChanged.current(next);
    lastValidTransform.current = next;
  };

  const resetTransform = () => {
    const current = runtime.current;
    if (!current) return;
    const before = readTransform(current.modelRoot);
    if (!resetEditableTransform(current.modelRoot)) return;
    const next = readTransform(current.modelRoot);
    if (history.current.commit(next)) setHistoryState(history.current.getState());
    lastValidTransform.current = next;
    if (before.position.some((value, axis) => value !== next.position[axis]) || before.rotation.some((value, axis) => value !== next.rotation[axis]) || before.scale.some((value, axis) => value !== next.scale[axis])) publishTransform(next);
  };

  const renderTransformInputs = (component: TransformComponent, label: string) => <fieldset disabled={!editable || modelStatus !== 'loaded'} className="transform-row"><legend>{label}</legend>{(['X', 'Y', 'Z'] as const).map((axisLabel, axis) => {
    const rawValue = component === 'rotation' ? radiansToDegrees(transform.rotation[axis as Axis]) : transform[component][axis as Axis];
    const key = `${component}-${axis}`;
    return <label key={axisLabel}>{axisLabel}<input aria-label={`${label} ${axisLabel}`} type="number" step="any" value={draftValues[key] ?? Number(rawValue.toFixed(4))} onChange={(event) => applyNumericValue(component, axis as Axis, event.currentTarget.value)} onBlur={() => setDraftValues((drafts) => { const next = { ...drafts }; delete next[key]; return next; })} /></label>;
  })}</fieldset>;

  const selectedMaterial = materialInventory.materials.find((entry) => entry.id === selectedMaterialId);
  const exportModel = async () => {
    if (!runtime.current || modelStatus !== 'loaded' || !onExportModel || exporting) return;
    setExporting(true); setExportMessage('');
    try {
      const bytes = await exportEditedModelGlb(runtime.current.modelRoot);
      const destination = await onExportModel(bytes);
      if (destination) setExportMessage('Düzenlenmiş GLB dışa aktarıldı.');
    } catch (error) {
      console.error('[GLB_EXPORT]', error);
      setExportMessage('Dışa aktarma başarısız. GLB verisini veya hedef dosya konumunu kontrol edin.');
    } finally { setExporting(false); }
  };

  return <><section className="viewport"><div ref={mount} className="canvas" />{modelStatus === 'loading' && <div className="viewport-message" role="status">{loadingMessage ?? 'Model yükleniyor…'}</div>}{(modelStatus === 'error' || errorMessage) && <div className="viewport-message error" role="alert">{errorMessage ?? 'Model görüntülenemedi. GLB dosyasını yeniden açmayı deneyin.'}</div>}<div className="viewport-toolbar"><span>Perspektif</span><button onClick={() => setWire((value) => !value)} className={wire ? 'active' : ''}>Tel kafes</button><span>{triangles}</span></div></section>{editable && <div className="transform-panel" aria-label="Model dönüşüm araçları">
    <div className="transform-tools"><span>Araç</span>{([['translate', 'Taşı'], ['rotate', 'Döndür'], ['scale', 'Ölçekle']] as const).map(([mode, title]) => <button key={mode} type="button" disabled={modelStatus !== 'loaded'} aria-pressed={transformMode === mode} className={transformMode === mode ? 'active' : ''} onClick={() => setTransformMode(mode)}>{title}</button>)}<button type="button" disabled={modelStatus !== 'loaded'} onClick={resetTransform}>Sıfırla</button><button type="button" disabled={!historyState.canUndo || modelStatus !== 'loaded'} title="Geri al (Ctrl+Z)" onClick={undoEdit}>Geri Al</button><button type="button" disabled={!historyState.canRedo || modelStatus !== 'loaded'} title="Yinele (Ctrl+Y)" onClick={redoEdit}>Yinele</button>{onExportModel && <button type="button" disabled={modelStatus !== 'loaded' || exporting} onClick={() => void exportModel()}>{exporting ? 'GLB hazırlanıyor…' : 'Düzenlenmiş GLB dışa aktar'}</button>}</div>
    {exportMessage && <p className="muted" role="status">{exportMessage}</p>}
    <div className="transform-values">{renderTransformInputs('position', 'Konum')}{renderTransformInputs('rotation', 'Dönüş (°)')}{renderTransformInputs('scale', 'Ölçek')}</div>
    <label className="uniform-scale"><input type="checkbox" checked={uniformScale} disabled={modelStatus !== 'loaded'} onChange={(event) => setUniformScale(event.currentTarget.checked)} />Tek tip ölçek</label>
    <section className="material-panel" aria-label="Materyal düzenleme">
      <h3>Materyal</h3>
      {materialInventory.materials.length > 0 ? <label>Seçili materyal<select aria-label="Materyal seçimi" disabled={modelStatus !== 'loaded'} value={selectedMaterialId} onChange={(event) => setSelectedMaterialId(event.currentTarget.value)}>{materialInventory.materials.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} · {entry.meshCount} mesh</option>)}</select></label> : <p className="muted">Bu modelde materyal bulunamadı.</p>}
      {materialInventory.unassignedMeshCount > 0 && <p className="muted">Materyali olmayan mesh: {materialInventory.unassignedMeshCount}</p>}
      {selectedMaterial && !selectedMaterial.supported && <p className="material-unsupported" role="status">{selectedMaterial.type} temel PBR düzenlemesini desteklemiyor; materyal bu model için salt okunur.</p>}
      {selectedMaterial?.supported && selectedMaterial.values && <div className="material-fields">
        <label>Materyal adı<input aria-label="Materyal adı" type="text" maxLength={128} value={selectedMaterial.values.name} disabled={modelStatus !== 'loaded'} onChange={(event) => editMaterial('name', event.currentTarget.value)} /></label>
        <label>Base Color<input aria-label="Base Color" type="color" value={selectedMaterial.values.baseColor} disabled={modelStatus !== 'loaded'} onChange={(event) => editMaterial('baseColor', event.currentTarget.value)} /></label>
        <label>Roughness<input aria-label="Roughness" type="number" min="0" max="1" step="0.01" value={selectedMaterial.values.roughness} disabled={modelStatus !== 'loaded'} onChange={(event) => editMaterial('roughness', event.currentTarget.value)} /></label>
        <label>Metalness<input aria-label="Metalness" type="number" min="0" max="1" step="0.01" value={selectedMaterial.values.metalness} disabled={modelStatus !== 'loaded'} onChange={(event) => editMaterial('metalness', event.currentTarget.value)} /></label>
        <label>Opacity<input aria-label="Opacity" type="number" min="0" max="1" step="0.01" value={selectedMaterial.values.opacity} disabled={modelStatus !== 'loaded'} onChange={(event) => editMaterial('opacity', event.currentTarget.value)} /></label>
      </div>}
    </section>
  </div>}</>;
}
