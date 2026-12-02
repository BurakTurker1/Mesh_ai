type WindowLike = { isDestroyed(): boolean; isMinimized(): boolean; restore(): void; show(): void; focus(): void };
type AppLike = { requestSingleInstanceLock(): boolean; quit(): void; on(event: 'second-instance', listener: () => void): void };
export type SingleInstanceGuard = { locked: boolean; windowCreated(): void };

export function acquireSingleInstance(app: AppLike, getWindow: () => WindowLike | null): SingleInstanceGuard {
  if (!app.requestSingleInstanceLock()) { app.quit(); return { locked: false, windowCreated: () => undefined }; }
  let pendingFocus = false;
  const focus = () => {
    const window = getWindow();
    if (!window || window.isDestroyed()) { pendingFocus = true; return; }
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    pendingFocus = false;
  };
  app.on('second-instance', () => {
    focus();
  });
  return { locked: true, windowCreated: () => { if (pendingFocus) focus(); } };
}
