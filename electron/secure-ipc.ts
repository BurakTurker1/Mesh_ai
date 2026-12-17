import type { IpcMainInvokeEvent } from 'electron';
import { assertPayloadSize } from './security';

export type InvokeCallback = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
export type InvokeListener = (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>;
export type IpcRegistrar = { handle(channel: string, listener: InvokeListener): void };

export function registerSecureIpcHandler(
  ipc: IpcRegistrar,
  channel: string,
  callback: InvokeCallback,
  assertSender: (event: IpcMainInvokeEvent) => void,
  validatePayload: (args: unknown[]) => void = (args) => assertPayloadSize(args),
): void {
  ipc.handle(channel, async (event, ...args) => {
    try {
      assertSender(event);
      validatePayload(args);
      return await callback(event, ...args);
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as NodeJS.ErrnoException).code) : '';
      const message = code ? 'İstenen dosyaya erişilemiyor veya dosya geçersiz.' : error instanceof Error ? error.message : 'İstek tamamlanamadı.';
      console.error(`[IPC:${channel}] ${code || 'REQUEST_REJECTED'}`);
      throw new Error(message.length <= 240 ? message : 'İstek tamamlanamadı.');
    }
  });
}
