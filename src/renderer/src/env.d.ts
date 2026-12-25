/// <reference types="vite/client" />

import type { MaxScopeAPI } from '@shared/ipc';

declare global {
  interface Window {
    maxScope: MaxScopeAPI;
  }
}

export {};
