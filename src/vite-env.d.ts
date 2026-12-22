/// <reference types="vite/client" />
import type { IGuardApi } from '../electron/preload';

declare global {
  interface Window {
    iguard: IGuardApi;
  }
}
