/// <reference types="vite/client" />

// Build-time variables of the SPA (design §12.1). VITE_API_URL is the only one.
interface ImportMetaEnv {
  // The API base URL, such as the Render URL; empty means same origin, as in dev. The value is
  // public: Vite writes it into the JavaScript every visitor downloads, so it must never hold a
  // secret (22.2).
  readonly VITE_API_URL: string;
}
