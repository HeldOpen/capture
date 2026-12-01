// Built as an IIFE to /capture.js (see vite.loader.config.ts).
import { boot } from './loader-boot';

/** Replaced at build time with the hashed core chunk path, e.g. "assets/script-entry-ab12cd.js". */
declare const __CAPTURE_ENTRY__: string;

boot(
  typeof window === 'undefined' || typeof document === 'undefined' ? null : { window, document },
  __CAPTURE_ENTRY__,
  (url) => import(/* @vite-ignore */ url),
);
