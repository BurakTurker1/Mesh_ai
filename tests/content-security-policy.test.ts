import { describe, expect, it } from 'vitest';
import { buildContentSecurityPolicy, VITE_REACT_PREAMBLE_HASH } from '../electron/content-security-policy';

function sourceDirective(policy: string): string {
  return policy.split(';').map((item) => item.trim()).find((item) => item.startsWith('script-src ')) ?? '';
}

describe('Electron content security policy', () => {
  it('allows only the pinned Vite React preamble in development without unsafe script sources', () => {
    const policy = buildContentSecurityPolicy(true);
    const scripts = sourceDirective(policy);
    expect(scripts).toContain(VITE_REACT_PREAMBLE_HASH);
    expect(scripts).not.toContain('unsafe-inline');
    expect(scripts).not.toContain('unsafe-eval');
    expect(policy).toContain('ws://127.0.0.1:5173');
    expect(policy).toContain("object-src 'none'");
  });

  it('keeps production scripts self-only and excludes the development server', () => {
    const policy = buildContentSecurityPolicy(false);
    expect(sourceDirective(policy)).toBe("script-src 'self'");
    expect(policy).not.toContain('127.0.0.1:5173');
    expect(policy).not.toContain(VITE_REACT_PREAMBLE_HASH);
  });
});
