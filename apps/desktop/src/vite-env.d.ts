/// <reference types="vite/client" />

import type { useApp } from "./store";

declare global {
  interface Window {
    /** The app's store, in development builds only. */
    __sakana?: typeof useApp;
  }
}

export {};
