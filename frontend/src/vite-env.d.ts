/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Public base URL of the MandiPulse API (no secrets: everything in the bundle is public). */
  readonly VITE_API_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
