/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SYNC_SERVER_URL?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}

// Complément minimal pour Chromium : l'ouverture de dossier n'est pas encore
// typée dans toutes les versions de lib.dom.
interface OpenReelDirectoryPickerOptions {
  id?: string;
  mode?: 'read' | 'readwrite';
  startIn?: string | FileSystemHandle;
}
interface Window {
  showDirectoryPicker?(options?: OpenReelDirectoryPickerOptions): Promise<FileSystemDirectoryHandle>;
}
