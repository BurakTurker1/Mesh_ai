import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRendererCloseGuard } from '../electron/renderer-close';

afterEach(() => vi.useRealTimers());

describe('renderer close fallback', () => {
  it('closes after a bounded wait when the renderer never became ready', () => {
    vi.useFakeTimers();
    const requestRendererClose = vi.fn();
    const closeWindow = vi.fn();
    const confirmUnresponsiveClose = vi.fn(async () => true);
    const guard = createRendererCloseGuard({ rendererReady: () => false, requestRendererClose, closeWindow, confirmUnresponsiveClose, timeoutMs: 500 });
    guard.request();
    expect(requestRendererClose).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(500);
    expect(closeWindow).toHaveBeenCalledOnce();
    expect(confirmUnresponsiveClose).not.toHaveBeenCalled();
  });

  it('asks before closing when a previously ready renderer does not acknowledge', async () => {
    vi.useFakeTimers();
    const closeWindow = vi.fn();
    const confirmUnresponsiveClose = vi.fn(async () => false);
    const guard = createRendererCloseGuard({ rendererReady: () => true, requestRendererClose: vi.fn(), closeWindow, confirmUnresponsiveClose, timeoutMs: 500 });
    guard.request();
    vi.advanceTimersByTime(500);
    await Promise.resolve();
    expect(confirmUnresponsiveClose).toHaveBeenCalledOnce();
    expect(closeWindow).not.toHaveBeenCalled();
    guard.approve();
    expect(closeWindow).toHaveBeenCalledOnce();
  });

  it('cancels the fallback after a renderer acknowledgement and clears it on disposal', () => {
    vi.useFakeTimers();
    const closeWindow = vi.fn();
    const confirmUnresponsiveClose = vi.fn(async () => true);
    const guard = createRendererCloseGuard({ rendererReady: () => true, requestRendererClose: vi.fn(), closeWindow, confirmUnresponsiveClose, timeoutMs: 500 });
    guard.request();
    guard.acknowledge();
    vi.advanceTimersByTime(1_000);
    expect(confirmUnresponsiveClose).not.toHaveBeenCalled();
    guard.request();
    guard.dispose();
    vi.advanceTimersByTime(1_000);
    expect(closeWindow).not.toHaveBeenCalled();
  });
});
