// The bridge to the runtime, transport-agnostic.
//
// `RuntimeClient` correlates requests with responses and fans notifications
// out, over anything that can carry JSON strings both ways. The desktop app
// talks to the runtime over a Tauri channel; in a browser (development, tests)
// the same client runs over a WebSocket to the standalone `sakana-runtime`.

import type { Method, Params, Result, RpcError, RpcNotification, RpcResponse } from "./rpc";

/** How the connection stands. */
export type TransportStatus = "connecting" | "open" | "closed";

/** Anything that carries the runtime's JSON envelope. */
export interface Transport {
  readonly kind: "websocket" | "tauri";
  /** Send one request as a JSON string. Throws when the transport is not open. */
  send(text: string): void;
  close(): void;
  /** Receive every response and notification; returns the unsubscribe function. */
  onMessage(handler: (message: RpcResponse | RpcNotification) => void): () => void;
  /** Follow the connection; returns the unsubscribe function. */
  onStatus(handler: (status: TransportStatus) => void): () => void;
}

/** A call the runtime refused, with its machine-readable code. */
export class RpcCallError extends Error {
  readonly code: string;
  readonly data: Record<string, unknown> | undefined;

  constructor(error: RpcError) {
    super(error.message);
    this.name = "RpcCallError";
    this.code = error.code;
    this.data = error.data;
  }

  /** The error itself when `error` is one of these, else `undefined`. */
  static from(error: unknown): RpcCallError | undefined {
    return error instanceof RpcCallError ? error : undefined;
  }

  /** Whether `error` is a call failure with `code`. */
  static is(error: unknown, code: string): error is RpcCallError {
    return error instanceof RpcCallError && error.code === code;
  }
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** Calls and notifications over a transport. */
export class RuntimeClient {
  readonly transport: Transport;
  #nextId = 1;
  readonly #pending = new Map<number, Pending>();
  readonly #listeners = new Set<(notification: RpcNotification) => void>();
  #closed = false;

  constructor(transport: Transport, private readonly defaultTimeoutMs = 120_000) {
    this.transport = transport;
    transport.onMessage((message) => this.#receive(message));
  }

  /** Call a method. Resolves with its result; rejects with an [`RpcCallError`]. */
  call<M extends Method>(method: M, params?: Params<M>): Promise<Result<M>> {
    return new Promise<Result<M>>((resolve, reject) => {
      if (this.#closed) {
        reject(new RpcCallError({ code: "client.closed", message: "the runtime connection is closed" }));
        return;
      }
      const id = this.#nextId++;
      // Login waits on the user, and a shutdown waits on running turns.
      const patient = method === "auth.login.wait" || method === "session.close" || method === "session.delete";
      const timer = patient
        ? undefined
        : setTimeout(() => {
            this.#pending.delete(id);
            reject(new RpcCallError({ code: "client.timeout", message: `${method} did not answer in time` }));
          }, this.defaultTimeoutMs);
      this.#pending.set(id, {
        resolve: (value) => resolve(value as Result<M>),
        reject,
        timer,
      });
      try {
        this.transport.send(JSON.stringify({ id, method, params: params ?? {} }));
      } catch (error) {
        this.#pending.delete(id);
        if (timer) clearTimeout(timer);
        reject(new RpcCallError({ code: "client.disconnected", message: error instanceof Error ? error.message : String(error) }));
      }
    });
  }

  /** Receive every notification; returns the unsubscribe function. */
  onNotification(handler: (notification: RpcNotification) => void): () => void {
    this.#listeners.add(handler);
    return () => this.#listeners.delete(handler);
  }

  /** Fail every call in flight and stop. */
  dispose(): void {
    this.#closed = true;
    for (const [id, pending] of this.#pending) {
      if (pending.timer) clearTimeout(pending.timer);
      pending.reject(new RpcCallError({ code: "client.closed", message: "the runtime connection is closed" }));
      this.#pending.delete(id);
    }
    this.transport.close();
  }

  #receive(message: RpcResponse | RpcNotification): void {
    if ("id" in message && (message.ok === true || message.ok === false)) {
      const pending = this.#pending.get(message.id);
      if (!pending) return;
      this.#pending.delete(message.id);
      if (pending.timer) clearTimeout(pending.timer);
      if (message.ok) pending.resolve(message.result);
      else pending.reject(new RpcCallError(message.error ?? { code: "unknown", message: "the runtime reported no error" }));
      return;
    }
    if ("method" in message) {
      for (const listener of this.#listeners) listener(message as RpcNotification);
    }
  }
}

/** The WebSocket transport: reconnects with backoff until closed. */
export class WebSocketTransport implements Transport {
  readonly kind = "websocket" as const;
  readonly url: string;
  #socket: WebSocket | null = null;
  #handlers = new Set<(message: RpcResponse | RpcNotification) => void>();
  #statusHandlers = new Set<(status: TransportStatus) => void>();
  #closed = false;
  #retry = 0;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** Requests written before the socket is up; sent as soon as it opens. */
  #waiting: string[] = [];

  constructor(url: string, private readonly reconnect = true, private readonly backoffMs = [250, 500, 1000, 2000, 4000]) {
    this.url = url;
    this.#connect();
  }

  send(text: string): void {
    if (this.#closed) throw new Error("the runtime connection is closed");
    if (!this.#socket || this.#socket.readyState !== WebSocket.OPEN) {
      this.#waiting.push(text);
      return;
    }
    this.#socket.send(text);
  }

  close(): void {
    this.#closed = true;
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    this.#socket?.close();
    this.#socket = null;
  }

  onMessage(handler: (message: RpcResponse | RpcNotification) => void): () => void {
    this.#handlers.add(handler);
    return () => this.#handlers.delete(handler);
  }

  onStatus(handler: (status: TransportStatus) => void): () => void {
    this.#statusHandlers.add(handler);
    return () => this.#statusHandlers.delete(handler);
  }

  #setStatus(status: TransportStatus): void {
    for (const handler of this.#statusHandlers) handler(status);
  }

  #connect(): void {
    if (this.#closed) return;
    this.#setStatus("connecting");
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url);
    } catch {
      this.#scheduleRetry();
      return;
    }
    this.#socket = socket;
    socket.addEventListener("open", () => {
      if (this.#socket !== socket) return;
      this.#retry = 0;
      this.#setStatus("open");
      // Whatever was asked for before the connection was ready.
      const waiting = this.#waiting;
      this.#waiting = [];
      for (const text of waiting) socket.send(text);
    });
    socket.addEventListener("message", (event) => {
      let message: RpcResponse | RpcNotification;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      for (const handler of this.#handlers) handler(message);
    });
    socket.addEventListener("close", () => {
      if (this.#socket !== socket) return;
      this.#socket = null;
      this.#setStatus("closed");
      if (this.reconnect) this.#scheduleRetry();
    });
    socket.addEventListener("error", () => {
      // The close event that follows handles the reconnection.
    });
  }

  #scheduleRetry(): void {
    if (this.#closed || this.#retryTimer) return;
    const delay = this.backoffMs[Math.min(this.#retry, this.backoffMs.length - 1)];
    this.#retry += 1;
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined;
      this.#connect();
    }, delay);
  }
}

/** Where a browser build finds the runtime: `?ws=<url>`, else a remembered one. */
export function storedRuntimeUrl(): string | null {
  if (typeof window === "undefined") return null;
  const fromQuery = new URLSearchParams(window.location.search).get("ws");
  if (fromQuery) return fromQuery;
  try {
    return window.localStorage.getItem("sakana.runtime.url");
  } catch {
    return null;
  }
}

/** Remember (or, with `null`, forget) a runtime URL for the next launch. */
export function storeRuntimeUrl(url: string | null): void {
  try {
    if (url) window.localStorage.setItem("sakana.runtime.url", url);
    else window.localStorage.removeItem("sakana.runtime.url");
  } catch {
    // Storage may be unavailable; the query string still works.
  }
}

/** Whether a string is a `ws://` or `wss://` URL. */
export function isRuntimeUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "ws:" || url.protocol === "wss:") && url.pathname.length > 1;
  } catch {
    return false;
  }
}

