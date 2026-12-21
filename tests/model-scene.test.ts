import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { applyTransform, applyUniformScaleFromAxis, applyWireframe, clearEditableModelRoot, createEditableModelRoot, degreesToRadians, disposeObjectResources, frameCameraOnObject, observeViewportResize, radiansToDegrees, readTransform, replaceImportedModel, resetEditableTransform, startViewportAnimation, updateTransformValue } from '../src/model-scene';

const roots: THREE.Group[] = [];
function editableRoot() { const root = createEditableModelRoot(); roots.push(root); return root; }
afterEach(() => { for (const root of roots.splice(0)) disposeObjectResources(root); });

function meshWithResources(): { mesh: THREE.Mesh; geometry: THREE.BoxGeometry; material: THREE.MeshStandardMaterial; texture: THREE.Texture } {
  const geometry = new THREE.BoxGeometry(2, 4, 6);
  const texture = new THREE.Texture();
  const material = new THREE.MeshStandardMaterial({ map: texture });
  return { mesh: new THREE.Mesh(geometry, material), geometry, material, texture };
}

describe('editable model scene foundation', () => {
  it('applies position and rotation values to the editable root and converts UI degrees to radians', () => {
    const root = editableRoot();
    expect(updateTransformValue(root, 'position', 1, 4.5)).toBe(true);
    expect(updateTransformValue(root, 'rotation', 2, 90)).toBe(true);
    expect(root.position.toArray()).toEqual([0, 4.5, 0]);
    expect(root.rotation.z).toBeCloseTo(Math.PI / 2);
    expect(radiansToDegrees(root.rotation.z)).toBeCloseTo(90);
    expect(degreesToRadians(-180)).toBeCloseTo(-Math.PI);
  });

  it('supports uniform and independent scale edits, rejects invalid values, and resets to model initial transform', () => {
    const root = editableRoot();
    replaceImportedModel(root, new THREE.Group());
    expect(updateTransformValue(root, 'scale', 1, 2.5, true)).toBe(true);
    expect(root.scale.toArray()).toEqual([2.5, 2.5, 2.5]);
    expect(updateTransformValue(root, 'scale', 2, 3, false)).toBe(true);
    expect(root.scale.toArray()).toEqual([2.5, 2.5, 3]);
    const before = readTransform(root);
    expect(updateTransformValue(root, 'scale', 0, 0, false)).toBe(false);
    expect(applyTransform(root, { ...before, position: [Number.NaN, 0, 0] })).toBe(false);
    expect(readTransform(root)).toEqual(before);
    expect(resetEditableTransform(root)).toBe(true);
    expect(readTransform(root)).toEqual({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] });
  });

  it('keeps the original axis proportions when a gizmo scale drag is uniform', () => {
    const root = editableRoot();
    const start = { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [2, 3, 4] as [number, number, number] };
    applyTransform(root, start);
    root.scale.x = 4;
    expect(applyUniformScaleFromAxis(root, start, 'X')).toBe(true);
    expect(root.scale.toArray()).toEqual([4, 6, 8]);
    expect(applyUniformScaleFromAxis(root, start, null)).toBe(false);
  });

  it('places imported GLB content under one identity editable root and stores its initial transform', () => {
    const root = editableRoot();
    const imported = new THREE.Group();
    imported.name = 'ImportedGLB';
    imported.add(meshWithResources().mesh);

    const initial = replaceImportedModel(root, imported);

    expect(root.name).toBe('EditableModelRoot');
    expect(root.children).toEqual([imported]);
    expect(root.userData.initialTransform).toEqual(initial);
    expect(initial).toEqual({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] });
  });

  it('frames the camera from bounds without changing root or imported model transforms', () => {
    const root = editableRoot();
    const imported = new THREE.Group();
    imported.position.set(7, 1, -2);
    imported.rotation.set(0.2, 0.4, -0.1);
    imported.scale.set(1.5, 0.75, 2);
    imported.add(meshWithResources().mesh);
    replaceImportedModel(root, imported);
    const beforeRoot = readTransform(root);
    const beforeImported = { position: imported.position.clone(), rotation: imported.rotation.clone(), scale: imported.scale.clone() };
    const camera = new THREE.PerspectiveCamera(45, 1.6, 0.1, 100);
    const target = new THREE.Vector3();

    expect(frameCameraOnObject(camera, target, root)).toBe(true);

    expect(readTransform(root)).toEqual(beforeRoot);
    expect(imported.position.equals(beforeImported.position)).toBe(true);
    expect(imported.rotation.equals(beforeImported.rotation)).toBe(true);
    expect(imported.scale.equals(beforeImported.scale)).toBe(true);
    const boundsCenter = new THREE.Box3().setFromObject(root).getCenter(new THREE.Vector3());
    expect(target.distanceTo(boundsCenter)).toBeLessThan(1e-8);
    expect(camera.position.distanceTo(target)).toBeGreaterThan(0);
  });

  it('replaces an imported model and disposes its geometry, material, and texture', () => {
    const root = editableRoot();
    const old = meshWithResources();
    const geometryDispose = vi.spyOn(old.geometry, 'dispose');
    const materialDispose = vi.spyOn(old.material, 'dispose');
    const textureDispose = vi.spyOn(old.texture, 'dispose');
    replaceImportedModel(root, old.mesh);
    const next = new THREE.Group();
    next.name = 'NextGLB';

    replaceImportedModel(root, next);

    expect(root.children).toEqual([next]);
    expect(old.mesh.parent).toBeNull();
    expect(geometryDispose).toHaveBeenCalledOnce();
    expect(materialDispose).toHaveBeenCalledOnce();
    expect(textureDispose).toHaveBeenCalledOnce();
    expect(root.userData.initialTransform).toEqual(readTransform(root));
  });

  it('removes old content and restores the editable root identity when the model is cleared', () => {
    const root = editableRoot();
    const imported = new THREE.Group();
    imported.add(meshWithResources().mesh);
    replaceImportedModel(root, imported);
    root.position.set(3, 4, 5);
    root.rotation.y = 1;
    root.scale.setScalar(2);

    clearEditableModelRoot(root);

    expect(root.children).toHaveLength(0);
    expect(readTransform(root)).toEqual({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] });
    expect(root.userData.initialTransform).toBeUndefined();
  });

  it('safely declines to frame empty or invalid geometry', () => {
    const root = editableRoot();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    const initialCameraPosition = camera.position.clone();
    const target = new THREE.Vector3(3, 4, 5);

    expect(frameCameraOnObject(camera, target, root)).toBe(false);
    const invalid = new THREE.BufferGeometry();
    invalid.setAttribute('position', new THREE.Float32BufferAttribute([Number.NaN, 0, 0, 1, 1, 1, 0, 1, 0], 3));
    root.add(new THREE.Mesh(invalid, new THREE.MeshBasicMaterial()));
    expect(frameCameraOnObject(camera, target, root)).toBe(false);
    expect(camera.position.equals(initialCameraPosition)).toBe(true);
    expect(target.toArray()).toEqual([3, 4, 5]);
  });

  it('applies wireframe to single and multi-material meshes without reloading content', () => {
    const root = editableRoot();
    const single = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    const first = new THREE.MeshStandardMaterial();
    const second = new THREE.MeshStandardMaterial();
    const multi = new THREE.Mesh(new THREE.BoxGeometry(), [first, second]);
    root.add(single, multi);

    applyWireframe(root, true);

    expect((single.material as THREE.MeshStandardMaterial).wireframe).toBe(true);
    expect(first.wireframe).toBe(true);
    expect(second.wireframe).toBe(true);
    expect(root.children).toEqual([single, multi]);
  });

  it('keeps exactly one scheduled render loop and cancels it on viewport teardown', () => {
    let nextId = 1;
    const callbacks = new Map<number, FrameRequestCallback>();
    const cancelled: number[] = [];
    const requestFrame = vi.fn((callback: FrameRequestCallback) => { const id = nextId++; callbacks.set(id, callback); return id; });
    const cancelFrame = vi.fn((id: number) => { cancelled.push(id); callbacks.delete(id); });
    const render = vi.fn();
    const stop = startViewportAnimation(render, requestFrame, cancelFrame);

    expect(callbacks.size).toBe(1);
    const [firstId, firstFrame] = [...callbacks.entries()][0];
    callbacks.delete(firstId);
    firstFrame(0);
    expect(render).toHaveBeenCalledOnce();
    expect(callbacks.size).toBe(1);
    const [pendingId, pendingFrame] = [...callbacks.entries()][0];
    stop();
    expect(cancelled).toEqual([pendingId]);
    pendingFrame(1);
    expect(render).toHaveBeenCalledOnce();
    expect(requestFrame).toHaveBeenCalledTimes(2);
  });

  it('observes the viewport once and disconnects the resize listener exactly once', () => {
    const target = {} as Element;
    const observe = vi.fn();
    const disconnect = vi.fn();
    const callback = vi.fn() as unknown as ResizeObserverCallback;
    const stop = observeViewportResize(target, callback, (received) => {
      expect(received).toBe(callback);
      return { observe, disconnect } as unknown as ResizeObserver;
    });

    expect(observe).toHaveBeenCalledOnce();
    expect(observe).toHaveBeenCalledWith(target);
    stop();
    stop();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('disposes viewport helper resources during scene teardown', () => {
    const scene = new THREE.Scene();
    const grid = new THREE.GridHelper(4, 4);
    const geometryDispose = vi.spyOn(grid.geometry, 'dispose');
    const materials = Array.isArray(grid.material) ? grid.material : [grid.material];
    const materialDisposals = materials.map((material) => vi.spyOn(material, 'dispose'));
    scene.add(grid);

    disposeObjectResources(scene);

    expect(geometryDispose).toHaveBeenCalledOnce();
    expect(materialDisposals.every((dispose) => dispose.mock.calls.length === 1)).toBe(true);
  });
});
