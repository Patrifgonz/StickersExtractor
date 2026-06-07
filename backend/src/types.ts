// Shared types between the Express backend and the Python extractor.

export interface ExtractorOptions {
  /** RGB threshold for "white-ish" pixels. 0-255. Default 245. */
  bgThreshold: number;
  /** Min area in pixels for a sticker to be kept. Default 500. */
  minArea: number;
  /** Padding in pixels around each sticker. Default 20. */
  padding: number;
  /** Morphological open kernel. Default 3. */
  morphOpen: number;
  /** Morphological close kernel. Default 5. */
  morphClose: number;
  /** Close small holes inside stickers. Default false (keep holes). */
  fillHoles: boolean;
  /** Use distance-transform watershed to split touching stickers. */
  useWatershed: boolean;
  /** Only run watershed on components above this area. Default 5000. */
  watershedMinArea: number;
  /** Min distance between watershed seeds. Default 30. */
  watershedMinDistance: number;
}

export const DEFAULT_OPTIONS: ExtractorOptions = {
  bgThreshold: 245,
  minArea: 500,
  padding: 20,
  morphOpen: 3,
  morphClose: 5,
  fillHoles: false,
  useWatershed: false,
  watershedMinArea: 5000,
  watershedMinDistance: 30,
};

export interface PythonSticker {
  id: number;
  filename: string;
  preview: string;
  width: number;
  height: number;
  source: string;
  area: number;
}

export interface PythonFile {
  id: number;
  filename: string;
  size: number;
}

export interface PythonManifest {
  stickers: PythonSticker[];
  files: PythonFile[];
  total: number;
  sources: string[];
  elapsed_seconds: number;
  config?: Record<string, unknown>;
}

export interface PythonJobResult {
  manifest: PythonManifest;
  stdout: string;
  stderr: string;
}

export interface SessionInfo {
  id: string;
  createdAt: number;
  fileCount: number;
  stickerCount: number;
  done: boolean;
  downloaded: boolean;
  options: ExtractorOptions;
}
