import type { ModelMaterialOverride, ModelTransform } from './types';

function copyTransform(value: ModelTransform): ModelTransform {
  return {
    position: [value.position[0], value.position[1], value.position[2]],
    rotation: [value.rotation[0], value.rotation[1], value.rotation[2]],
    scale: [value.scale[0], value.scale[1], value.scale[2]],
  };
}

function copyMaterial(value: ModelMaterialOverride): ModelMaterialOverride {
  return { ...value };
}

function equalTransform(left: ModelTransform, right: ModelTransform): boolean {
  return (['position', 'rotation', 'scale'] as const).every((part) => left[part].every((value, axis) => value === right[part][axis]));
}

export type EditHistoryAction =
  | { type: 'transform'; transform: ModelTransform }
  | { type: 'material'; materialId: string; value: ModelMaterialOverride };
type EditHistoryEntry = { undo: EditHistoryAction; redo: EditHistoryAction };
export type TransformHistoryState = { canUndo: boolean; canRedo: boolean; current: ModelTransform };
export type TransformShortcutEvent = { key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean; defaultPrevented: boolean; target: { tagName?: string; isContentEditable?: boolean } | null };

export function getTransformHistoryShortcut(event: TransformShortcutEvent): 'undo' | 'redo' | null {
  if (!event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return null;
  const target = event.target;
  if (target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName?.toUpperCase() ?? '')) return null;
  const key = event.key.toLowerCase();
  if (key === 'z' && !event.shiftKey) return 'undo';
  if (key === 'y' && !event.shiftKey) return 'redo';
  return null;
}

/** Bounded, renderer-independent edit history for model transforms and supported material values. */
export class TransformHistory {
  private past: EditHistoryEntry[] = [];
  private future: EditHistoryEntry[] = [];
  private present: ModelTransform;
  readonly limit: number;

  constructor(initial: ModelTransform, limit = 100) {
    if (!Number.isInteger(limit) || limit < 1) throw new Error('Geçmiş sınırı en az bir olmalıdır.');
    this.limit = limit;
    this.present = copyTransform(initial);
  }

  getState(): TransformHistoryState {
    return { canUndo: this.past.length > 0, canRedo: this.future.length > 0, current: copyTransform(this.present) };
  }

  commit(next: ModelTransform): boolean {
    if (equalTransform(this.present, next)) return false;
    const before = copyTransform(this.present);
    const after = copyTransform(next);
    this.push({ undo: { type: 'transform', transform: before }, redo: { type: 'transform', transform: after } });
    this.present = after;
    return true;
  }

  commitMaterial(before: ModelMaterialOverride, after: ModelMaterialOverride): boolean {
    if (before.materialId !== after.materialId) throw new Error('Materyal geçmiş kimliği eşleşmiyor.');
    if (before.name === after.name && before.baseColor.toLowerCase() === after.baseColor.toLowerCase() && before.roughness === after.roughness && before.metalness === after.metalness && before.opacity === after.opacity) return false;
    this.push({ undo: { type: 'material', materialId: before.materialId, value: copyMaterial(before) }, redo: { type: 'material', materialId: after.materialId, value: copyMaterial(after) } });
    return true;
  }

  private push(entry: EditHistoryEntry): void {
    this.past.push(entry);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  undo(): EditHistoryAction | null {
    const entry = this.past.pop();
    if (!entry) return null;
    this.future.push(entry);
    if (entry.undo.type === 'transform') this.present = copyTransform(entry.undo.transform);
    return entry.undo.type === 'transform'
      ? { type: 'transform', transform: copyTransform(entry.undo.transform) }
      : { type: 'material', materialId: entry.undo.materialId, value: copyMaterial(entry.undo.value) };
  }

  redo(): EditHistoryAction | null {
    const entry = this.future.pop();
    if (!entry) return null;
    this.past.push(entry);
    if (entry.redo.type === 'transform') this.present = copyTransform(entry.redo.transform);
    return entry.redo.type === 'transform'
      ? { type: 'transform', transform: copyTransform(entry.redo.transform) }
      : { type: 'material', materialId: entry.redo.materialId, value: copyMaterial(entry.redo.value) };
  }

  reset(initial: ModelTransform): void {
    this.past = [];
    this.future = [];
    this.present = copyTransform(initial);
  }
}
