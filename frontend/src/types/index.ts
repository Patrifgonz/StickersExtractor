export interface ExtractorOptions {
  bgThreshold: number;
  minArea: number;
  padding: number;
  morphOpen: number;
  morphClose: number;
  fillHoles: boolean;
  useWatershed: boolean;
  watershedMinArea: number;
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
}

export interface ProcessResponse {
  sessionId: string;
  total: number;
  sources: string[];
  elapsedSeconds: number;
  options: ExtractorOptions;
  config?: Record<string, unknown>;
  stickers: Sticker[];
}

export interface SessionResponse {
  sessionId: string;
}
