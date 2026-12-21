import * as THREE from 'three';
import type { ModelTransform } from './types';

export type EditableTransform = ModelTransform;

export type TransformMode = 'translate' | 'rotate' | 'scale';
export type TransformComponent = keyof EditableTransform;
export type Axis = 0 | 1 | 2;

export function degreesToRadians(degrees: number): number { return THREE.MathUtils.degToRad(degrees); }
export function radiansToDegrees(radians: number): number { return THREE.MathUtils.radToDeg(radians); }

export function isValidTransform(transform: EditableTransform): boolean {
  return [...transform.position, ...transform.rotation, ...transform.scale].every(Number.isFinite)
    && transform.position.every((value) => Math.abs(value) <= 1_000_000)
    && transform.rotation.every((value) => Math.abs(value) <= Math.PI * 1000)
    && transform.scale.every((value) => value >= 0.001 && value <= 10_000);
}

export function applyTransform(root: THREE.Object3D, transform: EditableTransform): boolean {
  if (!isValidTransform(transform)) return false;
  root.position.fromArray(transform.position);
  root.rotation.set(...transform.rotation);
  root.scale.fromArray(transform.scale);
  root.updateMatrix();
  return true;
}

export function updateTransformValue(root: THREE.Object3D, component: TransformComponent, axis: Axis, value: number, uniformScale = false): boolean {
  if (!Number.isFinite(value)) return false;
  const current = readTransform(root);
  const next = { ...current, [component]: [...current[component]] as [number, number, number] };
  const values = next[component];
  if (component === 'scale' && uniformScale) values[0] = values[1] = values[2] = value;
  else values[axis] = component === 'rotation' ? degreesToRadians(value) : value;
  return applyTransform(root, next);
}

export function resetEditableTransform(root: THREE.Group): boolean {
  const initial = root.userData.initialTransform as EditableTransform | undefined;
  return initial ? applyTransform(root, initial) : false;
}

export function applyUniformScaleFromAxis(root: THREE.Object3D, start: EditableTransform, axis: 'X' | 'Y' | 'Z' | null): boolean {
  const index = axis === 'X' ? 0 : axis === 'Y' ? 1 : axis === 'Z' ? 2 : null;
  if (index === null) return false;
  const startValue = start.scale[index];
  const ratio = root.scale.getComponent(index) / startValue;
  if (!Number.isFinite(ratio) || ratio <= 0) return false;
  const next = readTransform(root);
  next.scale = start.scale.map((value) => value * ratio) as [number, number, number];
  return applyTransform(root, next);
}

export function startViewportAnimation(renderFrame: () => void, requestFrame = requestAnimationFrame, cancelFrame = cancelAnimationFrame): () => void {
  let active = true;
  let frame = 0;
  const tick = () => {
    if (!active) return;
    renderFrame();
    frame = requestFrame(tick);
  };
  frame = requestFrame(tick);
  return () => {
    if (!active) return;
    active = false;
    cancelFrame(frame);
  };
}

export function observeViewportResize(target: Element, resize: ResizeObserverCallback, makeObserver: (callback: ResizeObserverCallback) => ResizeObserver = (callback) => new ResizeObserver(callback)): () => void {
  const observer = makeObserver(resize);
  observer.observe(target);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    observer.disconnect();
  };
}

export function createEditableModelRoot(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'EditableModelRoot';
  return root;
}

export function readTransform(root: THREE.Object3D): EditableTransform {
  return {
    position: [root.position.x, root.position.y, root.position.z],
    rotation: [root.rotation.x, root.rotation.y, root.rotation.z],
    scale: [root.scale.x, root.scale.y, root.scale.z],
  };
}

export function clearEditableModelRoot(root: THREE.Group): void {
  for (const child of [...root.children]) {
    root.remove(child);
    disposeObjectResources(child);
  }
  root.position.set(0, 0, 0);
  root.rotation.set(0, 0, 0);
  root.scale.set(1, 1, 1);
  delete root.userData.initialTransform;
}

export function replaceImportedModel(root: THREE.Group, imported: THREE.Object3D): EditableTransform {
  clearEditableModelRoot(root);
  root.add(imported);
  const initialTransform = readTransform(root);
  root.userData.initialTransform = initialTransform;
  return initialTransform;
}

export function applyWireframe(root: THREE.Object3D, enabled: boolean): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      if ('wireframe' in material && material.wireframe !== enabled) {
        material.wireframe = enabled;
        material.needsUpdate = true;
      }
    }
  });
}

export function frameCameraOnObject(camera: THREE.PerspectiveCamera, target: THREE.Vector3, object: THREE.Object3D): boolean {
  object.updateWorldMatrix(true, true);
  const bounds = new THREE.Box3().setFromObject(object);
  if (bounds.isEmpty()) return false;

  const { min, max } = bounds;
  const values = [min.x, min.y, min.z, max.x, max.y, max.z];
  if (!values.every(Number.isFinite)) return false;

  const size = bounds.getSize(new THREE.Vector3());
  const diagonal = size.length();
  if (!Number.isFinite(diagonal) || diagonal <= 0) return false;

  const center = bounds.getCenter(new THREE.Vector3());
  const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
  const safeAspect = Number.isFinite(camera.aspect) && camera.aspect > 0 ? camera.aspect : 1;
  const halfHorizontalFov = Math.atan(Math.tan(halfFov) * safeAspect);
  const limitingHalfFov = Math.max(0.01, Math.min(halfFov, halfHorizontalFov));
  const distance = Math.max(0.1, (diagonal / 2 / Math.tan(limitingHalfFov)) * 1.25);
  const direction = new THREE.Vector3(1, 0.75, 1).normalize();

  target.copy(center);
  camera.position.copy(center).addScaledVector(direction, distance);
  camera.near = Math.max(0.01, distance / 1000);
  camera.far = Math.max(100, distance + diagonal * 4);
  camera.lookAt(center);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return true;
}

export function disposeObjectResources(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((object) => {
    const drawable = object as THREE.Mesh;
    if (drawable.geometry?.isBufferGeometry) geometries.add(drawable.geometry);
    const assigned = drawable.material;
    if (!assigned) return;
    for (const material of Array.isArray(assigned) ? assigned : [assigned]) {
      materials.add(material);
      for (const value of Object.values(material)) {
        if (value && typeof value === 'object' && (value as THREE.Texture).isTexture) textures.add(value as THREE.Texture);
      }
    }
  });

  for (const geometry of geometries) geometry.dispose();
  for (const texture of textures) texture.dispose();
  for (const material of materials) material.dispose();
}
