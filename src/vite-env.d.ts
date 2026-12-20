/// <reference types="vite/client" />
import type { RigGuardApi } from '../electron/preload';

declare global {
  interface Window {
    rigguard: RigGuardApi;
  }
}
