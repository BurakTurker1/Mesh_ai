import { describe, expect, it } from 'vitest';
import { createProjectDocument } from '../src/project-core';
describe('project format invariants', () => {
  it('uses a versioned project document with the default UV atlas resolution', () => {
    const project = createProjectDocument('Chair', 'project-identifier-123', '0.3.0');
    expect(project.formatVersion).toBe(2);
    expect(project.metadata.name).toBe('Chair');
    expect(project.uvResolution).toBe(1024);
  });
});
