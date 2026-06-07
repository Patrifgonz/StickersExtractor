// Shared types between the Express backend and the Python splitter.

export interface SplitterOptions {
  /** Padding (px) added around each detected blob's bounding box. */
  padding: number;
  /** Negative padding (px) that shrinks the bbox inwards. */
  padNegative: number;
  /** Minimum area in pixels for a blob to be kept. */
  minArea: number;
  /** "White-ish" threshold (0-255) for images without alpha. */
  bgThreshold: number;
  /** Gaussian blur kernel size used for edge detection. */
  blurKsize: number;
  /** Largest side (px) used when downscaling for detection. */
  detectionMaxSide: number;
  /** Extra dilation to merge nearby pixels into a single blob. */
  mergeDilate: number;
  /** Size of the morphological close kernel applied to the blob mask. */
  morphCloseSize: number;
  /** Transparent pixels outside the blob within the bbox. */
  trimToBlob: boolean;
}

export const DEFAULT_OPTIONS: SplitterOptions = {
  padding: 20,
  padNegative: 0,
  minArea: 1500,
  bgThreshold: 240,
  blurKsize: 5,
  detectionMaxSide: 1600,
  mergeDilate: 0,
  morphCloseSize: 0,
  trimToBlob: false,
};

export interface PythonSticker {
  id: number;
  filename: string;
  preview: string;
  width: number;
  height: number;
  source: string;
  area: number;
  has_hole: boolean;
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
  options: SplitterOptions;
}
