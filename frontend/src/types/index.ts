export interface SplitterOptions {
  padding: number;
  padNegative: number;
  minArea: number;
  bgThreshold: number;
  blurKsize: number;
  detectionMaxSide: number;
  mergeDilate: number;
  morphCloseSize: number;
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

export interface Sticker {
  id: number;
  filename: string;
  preview: string;
  previewUrl: string;
  downloadUrl: string;
  width: number;
  height: number;
  source: string;
  area: number;
  has_hole: boolean;
}

export interface ProcessResponse {
  sessionId: string;
  total: number;
  sources: string[];
  elapsedSeconds: number;
  options: SplitterOptions;
  config?: Record<string, unknown>;
  stickers: Sticker[];
}

export interface SessionResponse {
  sessionId: string;
}
