export type BoundingBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type TrimOptions = {
  whiteThreshold?: number;
  padding?: number;
  treatTransparentAsBackground?: boolean;
};

const DEFAULT_WHITE_THRESHOLD = 245;
const DEFAULT_PADDING = 0;
const DEFAULT_TREAT_TRANSPARENT_AS_BG = true;
const TRANSPARENT_ALPHA_LIMIT = 16;

type ResolvedOptions = {
  whiteThreshold: number;
  padding: number;
  treatTransparentAsBackground: boolean;
};

function resolveOptions(options: TrimOptions = {}): ResolvedOptions {
  return {
    whiteThreshold: options.whiteThreshold ?? DEFAULT_WHITE_THRESHOLD,
    padding: options.padding ?? DEFAULT_PADDING,
    treatTransparentAsBackground:
      options.treatTransparentAsBackground ?? DEFAULT_TREAT_TRANSPARENT_AS_BG,
  };
}

function toImageData(
  source: HTMLImageElement | HTMLCanvasElement | ImageData
): ImageData {
  if (source instanceof ImageData) {
    return source;
  }
  const width =
    source instanceof HTMLImageElement
      ? source.naturalWidth > 0
        ? source.naturalWidth
        : source.width
      : source.width;
  const height =
    source instanceof HTMLImageElement
      ? source.naturalHeight > 0
        ? source.naturalHeight
        : source.height
      : source.height;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("trimStickerBorder: cannot acquire 2d context");
  }
  ctx.drawImage(source, 0, 0);
  return ctx.getImageData(0, 0, width, height);
}

function isBackgroundPixel(
  data: Uint8ClampedArray,
  byteIndex: number,
  options: ResolvedOptions
): boolean {
  if (
    options.treatTransparentAsBackground &&
    data[byteIndex + 3] < TRANSPARENT_ALPHA_LIMIT
  ) {
    return true;
  }
  const r = data[byteIndex];
  const g = data[byteIndex + 1];
  const b = data[byteIndex + 2];
  return (
    r >= options.whiteThreshold &&
    g >= options.whiteThreshold &&
    b >= options.whiteThreshold
  );
}

function floodFillFromCorner(
  visited: Uint8Array,
  width: number,
  height: number,
  startX: number,
  startY: number,
  data: Uint8ClampedArray,
  options: ResolvedOptions
): void {
  const startIndex = startY * width + startX;
  if (visited[startIndex] !== 0) {
    return;
  }
  if (!isBackgroundPixel(data, startIndex * 4, options)) {
    return;
  }
  const stack: number[] = [startIndex];
  visited[startIndex] = 1;
  while (stack.length > 0) {
    const pixelIndex = stack.pop() as number;
    const x = pixelIndex % width;
    const y = (pixelIndex - x) / width;

    if (x > 0) {
      const nIndex = pixelIndex - 1;
      if (
        visited[nIndex] === 0 &&
        isBackgroundPixel(data, nIndex * 4, options)
      ) {
        visited[nIndex] = 1;
        stack.push(nIndex);
      }
    }
    if (x < width - 1) {
      const nIndex = pixelIndex + 1;
      if (
        visited[nIndex] === 0 &&
        isBackgroundPixel(data, nIndex * 4, options)
      ) {
        visited[nIndex] = 1;
        stack.push(nIndex);
      }
    }
    if (y > 0) {
      const nIndex = pixelIndex - width;
      if (
        visited[nIndex] === 0 &&
        isBackgroundPixel(data, nIndex * 4, options)
      ) {
        visited[nIndex] = 1;
        stack.push(nIndex);
      }
    }
    if (y < height - 1) {
      const nIndex = pixelIndex + width;
      if (
        visited[nIndex] === 0 &&
        isBackgroundPixel(data, nIndex * 4, options)
      ) {
        visited[nIndex] = 1;
        stack.push(nIndex);
      }
    }
  }
}

export function findStickerBounds(
  source: HTMLImageElement | HTMLCanvasElement | ImageData,
  options: TrimOptions = {}
): BoundingBox {
  const resolved = resolveOptions(options);
  const imageData = toImageData(source);
  const { width, height, data } = imageData;

  const visited = new Uint8Array(width * height);
  const corners: Array<[number, number]> = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ];
  for (const [cx, cy] of corners) {
    floodFillFromCorner(visited, width, height, cx, cy, data, resolved);
  }

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      if (visited[rowOffset + x] === 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX === -1) {
    return { x: 0, y: 0, width, height };
  }

  const padding = resolved.padding;
  let x = Math.max(0, minX + padding);
  let y = Math.max(0, minY + padding);
  let w = Math.max(0, maxX - minX + 1 - 2 * padding);
  let h = Math.max(0, maxY - minY + 1 - 2 * padding);
  w = Math.min(width - x, w);
  h = Math.min(height - y, h);
  if (w < 0) w = 0;
  if (h < 0) h = 0;

  return { x, y, width: w, height: h };
}

export function cropToStickerBounds(
  source: HTMLImageElement | HTMLCanvasElement,
  options: TrimOptions = {}
): HTMLCanvasElement {
  const bounds = findStickerBounds(source, options);
  const canvas = document.createElement("canvas");
  canvas.width = bounds.width;
  canvas.height = bounds.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("trimStickerBorder: cannot acquire 2d context");
  }
  ctx.drawImage(
    source,
    bounds.x,
    bounds.y,
    bounds.width,
    bounds.height,
    0,
    0,
    bounds.width,
    bounds.height
  );
  return canvas;
}
