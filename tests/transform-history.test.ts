import { describe, expect, it } from 'vitest';
import { getTransformHistoryShortcut, TransformHistory } from '../src/transform-history';
import type { ModelTransform } from '../src/types';

const identity: ModelTransform = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
const edit = (part: keyof ModelTransform, axis: 0 | 1 | 2, value: number, current = identity): ModelTransform => {
  const next: ModelTransform = { position: [...current.position], rotation: [...current.rotation], scale: [...current.scale] };
  next[part][axis] = value;
  return next;
};

describe('TransformHistory', () => {
  it('maps Ctrl+Z and Ctrl+Y to history actions and ignores text-entry targets', () => {
    const event = (overrides: Partial<Parameters<typeof getTransformHistoryShortcut>[0]> = {}) => ({ key: 'z', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, defaultPrevented: false, target: null, ...overrides });
    expect(getTransformHistoryShortcut(event())).toBe('undo');
    expect(getTransformHistoryShortcut(event({ key: 'y' }))).toBe('redo');
    expect(getTransformHistoryShortcut(event({ target: { tagName: 'INPUT' } }))).toBeNull();
    expect(getTransformHistoryShortcut(event({ target: { tagName: 'textarea' } }))).toBeNull();
    expect(getTransformHistoryShortcut(event({ target: { tagName: 'SELECT' } }))).toBeNull();
    expect(getTransformHistoryShortcut(event({ target: { isContentEditable: true } }))).toBeNull();
    expect(getTransformHistoryShortcut(event({ ctrlKey: false }))).toBeNull();
    expect(getTransformHistoryShortcut(event({ shiftKey: true }))).toBeNull();
    expect(getTransformHistoryShortcut(event({ altKey: true }))).toBeNull();
  });

  it.each([
    { part: 'position', axis: 0, value: 2, expected: { position: [2, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] } },
    { part: 'rotation', axis: 1, value: Math.PI / 2, expected: { position: [0, 0, 0], rotation: [0, Math.PI / 2, 0], scale: [1, 1, 1] } },
    { part: 'scale', axis: 0, value: 2, expected: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [2, 1, 1] } },
  ] as const)('undoes and redoes $part changes', ({ part, axis, value, expected }) => {
    const history = new TransformHistory(identity);
    const next = edit(part, axis, value);
    expect(history.commit(next)).toBe(true);
    expect(history.undo()).toEqual({ type: 'transform', transform: identity });
    expect(history.redo()).toEqual({ type: 'transform', transform: next });
    expect(history.getState().current).toEqual(expected);
  });

  it('undoes multiple edits in reverse order and redoes them forward', () => {
    const history = new TransformHistory(identity);
    const position = edit('position', 0, 5);
    const rotation = edit('rotation', 1, Math.PI / 3, position);
    const scale = edit('scale', 2, 2.5, rotation);
    history.commit(position); history.commit(rotation); history.commit(scale);
    expect(history.undo()).toEqual({ type: 'transform', transform: rotation });
    expect(history.undo()).toEqual({ type: 'transform', transform: position });
    expect(history.redo()).toEqual({ type: 'transform', transform: rotation });
    expect(history.redo()).toEqual({ type: 'transform', transform: scale });
  });

  it('clears redo after a new edit and ignores an identical transform', () => {
    const history = new TransformHistory(identity);
    const moved = edit('position', 0, 1);
    expect(history.commit(moved)).toBe(true);
    expect(history.commit(moved)).toBe(false);
    expect(history.undo()).toEqual({ type: 'transform', transform: identity });
    expect(history.commit(edit('position', 1, 2))).toBe(true);
    expect(history.redo()).toBeNull();
  });

  it('returns null for empty undo/redo and bounds the stored history', () => {
    const history = new TransformHistory(identity, 2);
    expect(history.undo()).toBeNull();
    expect(history.redo()).toBeNull();
    const one = edit('position', 0, 1);
    const two = edit('position', 0, 2);
    const three = edit('position', 0, 3);
    history.commit(one); history.commit(two); history.commit(three);
    expect(history.undo()).toEqual({ type: 'transform', transform: two });
    expect(history.undo()).toEqual({ type: 'transform', transform: one });
    expect(history.undo()).toBeNull();
  });

  it('does not observe camera movement because only explicit model snapshots enter history', () => {
    const history = new TransformHistory(identity);
    const cameraPosition = [0, 0, 5];
    cameraPosition[0] = 8;
    expect(history.getState()).toEqual({ canUndo: false, canRedo: false, current: identity });
  });

  it('resets history when a different model becomes active', () => {
    const history = new TransformHistory(identity);
    history.commit(edit('position', 0, 7));
    const nextModelInitial: ModelTransform = { position: [3, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
    history.reset(nextModelInitial);
    expect(history.getState()).toEqual({ canUndo: false, canRedo: false, current: nextModelInitial });
  });

  it('undoes and redoes material edits in order with transforms in one shared stack', () => {
    const history = new TransformHistory(identity);
    const materialBefore = { materialId: 'material-0', name: 'Clay', baseColor: '#ffffff', roughness: 0.8, metalness: 0.1, opacity: 1 };
    const materialAfter = { ...materialBefore, baseColor: '#336699', roughness: 0.4 };
    const moved = edit('position', 0, 3);
    expect(history.commitMaterial(materialBefore, materialAfter)).toBe(true);
    history.commit(moved);
    expect(history.undo()).toEqual({ type: 'transform', transform: identity });
    expect(history.undo()).toEqual({ type: 'material', materialId: 'material-0', value: materialBefore });
    expect(history.redo()).toEqual({ type: 'material', materialId: 'material-0', value: materialAfter });
    expect(history.redo()).toEqual({ type: 'transform', transform: moved });
  });

  it('clears mixed material redo history after a new material edit', () => {
    const history = new TransformHistory(identity);
    const first = { materialId: 'material-0', name: 'Clay', baseColor: '#ffffff', roughness: 1, metalness: 0, opacity: 1 };
    const second = { ...first, roughness: 0.3 };
    expect(history.commitMaterial(first, second)).toBe(true);
    expect(history.undo()).toEqual({ type: 'material', materialId: 'material-0', value: first });
    expect(history.commitMaterial(first, { ...first, metalness: 0.6 })).toBe(true);
    expect(history.redo()).toBeNull();
  });
});
