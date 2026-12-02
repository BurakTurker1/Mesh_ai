export type RendererCloseOptions = {
  rendererReady(): boolean;
  requestRendererClose(): void;
  confirmUnresponsiveClose(): Promise<boolean>;
  closeWindow(): void;
  timeoutMs?: number;
};

export function createRendererCloseGuard(options: RendererCloseOptions) {
  const timeoutMs = options.timeoutMs ?? 5_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = false;
  let fallbackInProgress = false;
  let disposed = false;

  const clearPending = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    pending = false;
  };
  const close = () => {
    if (disposed) return;
    clearPending();
    options.closeWindow();
  };

  return {
    request(): void {
      if (disposed || pending || fallbackInProgress) return;
      pending = true;
      try { options.requestRendererClose(); } catch { /* bounded fallback handles an unavailable renderer */ }
      timer = setTimeout(() => {
        timer = undefined;
        if (!pending || disposed) return;
        pending = false;
        if (!options.rendererReady()) {
          close();
          return;
        }
        fallbackInProgress = true;
        void options.confirmUnresponsiveClose().then((approved) => {
          fallbackInProgress = false;
          if (approved) close();
        }, () => { fallbackInProgress = false; });
      }, timeoutMs);
    },
    acknowledge(): void { clearPending(); },
    approve(): void { close(); },
    dispose(): void {
      disposed = true;
      clearPending();
    },
  };
}
