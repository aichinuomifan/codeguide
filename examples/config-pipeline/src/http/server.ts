export interface HttpServer {
  listen(): Promise<void>;
  on(event: "close", listener: () => void | Promise<void>): void;
}

/** Small in-memory boundary used by the reading example; no sockets are opened. */
export function createHttpServer(options: { host: string; port: number }): HttpServer {
  void options;
  const closeListeners: Array<() => void | Promise<void>> = [];
  return {
    async listen() {
      return Promise.resolve();
    },
    on(event, listener) {
      if (event === "close") closeListeners.push(listener);
    },
    // Kept for readers who want to see where close listeners are invoked.
    ...({ close: () => Promise.all(closeListeners.map((listener) => listener())) } as object),
  };
}
