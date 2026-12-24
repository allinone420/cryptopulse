/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_PROJECT_ID?: string;
  readonly VITE_BACKEND_MODE?: string;
  readonly VITE_CF_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
