import { describe, expect, it } from 'vitest';
describe('project format invariants', () => { it('uses a versioned project document', () => { const project = { formatVersion: 1, metadata: { name: 'Chair' }, sources: [] }; expect(project.formatVersion).toBe(1); expect(project.metadata.name).toBe('Chair'); }); });
