type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };
export class Cdp {
  private id = 0; private pending = new Map<number, Pending>(); private socket: WebSocket; private listeners = new Map<string, (params: Record<string, unknown>) => void>();
  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.addEventListener('message', event => {
      const message = JSON.parse(String(event.data)) as { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message: string } };
      if (message.method) { this.listeners.get(message.method)?.(message.params ?? {}); return; }
      const waiting = message.id === undefined ? undefined : this.pending.get(message.id); if (!waiting) return;
      this.pending.delete(message.id!);
      if (message.error) waiting.reject(new Error(message.error.message)); else waiting.resolve(message.result);
    });
  }
  static async open(url: string) {
    const socket = new WebSocket(url);
    await new Promise((done, fail) => { socket.addEventListener('open', done); socket.addEventListener('error', fail); });
    return new Cdp(socket);
  }
  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}) {
    const id = ++this.id; this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise<T>((resolve, reject) => this.pending.set(id, { resolve: value => resolve(value as T), reject }));
  }
  async evaluate(expression: string) {
    const { result, exceptionDetails } = await this.send<{ result: { value?: unknown }; exceptionDetails?: { text: string } }>('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(`${exceptionDetails.text}: ${expression}`);
    return result.value;
  }
  /** One handler per event, such as Fetch.requestPaused. */
  on(method: string, handler: (params: Record<string, unknown>) => void) { this.listeners.set(method, handler); }
  close() { this.socket.close(); }
}
