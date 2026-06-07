"""
Sticker Extractor
=================
Separates individual stickers from one or more sheet images (PNG, JPG, JPEG)
and exports them as transparent PNGs packed into a downloadable ZIP.

Algorithm overview
------------------
1. Load image. If it has an alpha channel, the existing alpha is used as the
   "sticker vs background" mask. If there is no alpha, the background is
   detected by *flood fill from the image border* over the "white-ish" pixels
   only. This way, white pixels that are part of a sticker (eyes, clouds,
   reflections, white clothing, white text, white outlines, etc.) are
   preserved even when they look identical to the page background.

2. The resulting binary mask is cleaned with morphological operations
   (close + open) to remove small noise and to bridge tiny gaps between a
   sticker and the background.

3. Connected components are computed on the foreground (sticker) mask. Any
   component smaller than ``min_area`` is dropped as noise. For every kept
   component the bounding box is expanded by a configurable padding and the
   RGBA crop is saved as ``sticker_001.png``, ``sticker_002.png``, ...

4. Optionally, a distance-transform watershed step is applied per component
   to split touching stickers that ended up merged into a single connected
   blob. This is opt-in because it can over-segment on kawaii / planner
   designs that legitimately have white gaps.

The whole script runs on plain OpenCV + NumPy. No ML models, no cloud calls.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from dataclasses import dataclass, field, asdict
from pathlib import Path
from typing import List, Optional, Tuple

import cv2
import numpy as np


# ---------------------------------------------------------------------------
# Configuration dataclass
# ---------------------------------------------------------------------------
@dataclass
class ExtractorConfig:
    """All tunables live here. Mirror these in the backend/frontend."""

    # Threshold (0-255). All three channels of an RGB pixel must be strictly
    # greater than this value for it to be considered "white-ish" candidate
    # background. Higher = stricter (only pure white is treated as bg).
    bg_threshold: int = 245

    # Minimum area in pixels for a connected component to be kept. Lower it
    # to keep tiny stickers, raise it to filter more noise.
    min_area: int = 500

    # Pixels of extra transparent space around each detected sticker bbox.
    padding: int = 20

    # Size of the morphological structuring element. Bigger kernels remove
    # more speckle noise but can also erase thin lines on the sticker.
    morph_open: int = 3
    morph_close: int = 5

    # If True, run a distance-transform watershed on large components to try
    # to split touching stickers. Off by default because kawaii sheets often
    # have legitimate white gaps that watershed misreads as cuts.
    use_watershed: bool = False
    # A component is only eligible for watershed splitting if its area is
    # above this many pixels. Helps avoid splitting genuinely small stickers.
    watershed_min_area: int = 5000
    # Minimum distance between local maxima (in pixels) used as watershed
    # seeds. Smaller = more aggressive splitting.
    watershed_min_distance: int = 30

    # If True, holes inside the sticker (legitimate transparency windows) are
    # kept. If False, morphological close will fill them. Default keeps holes.
    preserve_holes: bool = True

    # Debug
    verbose: bool = True


# ---------------------------------------------------------------------------
# Result types
# ---------------------------------------------------------------------------
@dataclass
class ExtractedSticker:
    index: int
    image: np.ndarray
    source: str
    bbox: Tuple[int, int, int, int] = (0, 0, 0, 0)
    area: int = 0


# ---------------------------------------------------------------------------
# Image loading
# ---------------------------------------------------------------------------
def load_image(path: Path) -> Optional[np.ndarray]:
    """Read an image and return it as-is (BGRA if it had alpha, BGR otherwise)."""
    img = cv2.imread(str(path), cv2.IMREAD_UNCHANGED)
    if img is None:
        print(f"[error] Could not read image: {path}", file=sys.stderr)
        return None
    # Normalize to 3 or 4 channels
    if img.ndim == 2:
        img = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    return img


# ---------------------------------------------------------------------------
# Background detection
# ---------------------------------------------------------------------------
def is_whiteish_mask(bgr: np.ndarray, threshold: int) -> np.ndarray:
    """Return a uint8 mask (0/255) where every channel > threshold."""
    return np.all(bgr > threshold, axis=2).astype(np.uint8) * 255


def flood_fill_background_mask(
    shape: Tuple[int, int],
    whiteish: np.ndarray,
) -> np.ndarray:
    """
    Find background pixels by flood filling from the four borders through
    "white-ish" pixels only. Anything that the flood can reach is background;
    any white-ish region *enclosed* by non-white pixels is not touched and
    remains part of the sticker.

    ``whiteish`` is a 0/255 mask of the candidate background colour.
    Returns a 0/255 mask of the actual background.
    """
    h, w = shape
    # cv2.floodFill needs a (h+2, w+2) mask and a working copy of the image.
    ff_input = whiteish.copy()
    ff_mask = np.zeros((h + 2, w + 2), dtype=np.uint8)

    # Seed from all four sides (not just corners), so that a sticker that
    # touches the left edge of the sheet is still treated as foreground.
    # The flood will only travel through "white-ish" pixels.
    seeds: List[Tuple[int, int]] = []
    for x in range(w):
        seeds.append((x, 0))
        seeds.append((x, h - 1))
    for y in range(h):
        seeds.append((0, y))
        seeds.append((w - 1, y))

    background = np.zeros((h, w), dtype=np.uint8)
    lo = 1
    hi = 255
    fill_value = 128  # any non-zero value; the mask is what we read

    for sx, sy in seeds:
        if ff_input[sy, sx] == 0:
            continue
        if background[sy, sx] != 0:
            continue
        # Reset working mask for this flood pass
        ff_mask.fill(0)
        # When the source pixel is "white-ish" (>= 1), flood through it.
        # lo=1, hi=255 means: walk through any pixel whose value is between
        # 1 and 255 inclusive, which is exactly the white-ish region.
        num, _, _, _ = cv2.floodFill(ff_input, ff_mask, (sx, sy), fill_value,
                                      loDiff=(lo, lo, lo), upDiff=(hi, hi, hi))
        if num > 0:
            # The returned mask is (h+2)x(w+2). Strip the 1-px border.
            background = np.maximum(background, ff_mask[1:-1, 1:-1])

    return background


def build_foreground_mask(
    img: np.ndarray,
    cfg: ExtractorConfig,
) -> np.ndarray:
    """
    Build a 0/255 mask of "sticker" pixels (1 = sticker, 0 = background).

    If the source image already has an alpha channel, we trust it: pixels
    with alpha < 128 are considered background. If not, we fall back to the
    flood-fill-from-borders strategy so that white parts *inside* a sticker
    are preserved.
    """
    h, w = img.shape[:2]
    has_alpha = img.shape[2] == 4

    if has_alpha:
        alpha = img[:, :, 3]
        # Use the existing alpha directly. We still do a tiny morphological
        # cleanup later, but the source of truth is the alpha.
        foreground = (alpha >= 128).astype(np.uint8) * 255
    else:
        bgr = img[:, :, :3]
        whiteish = is_whiteish_mask(bgr, cfg.bg_threshold)
        background = flood_fill_background_mask((h, w), whiteish)
        foreground = (background == 0).astype(np.uint8) * 255

    return foreground


# ---------------------------------------------------------------------------
# Morphological cleanup
# ---------------------------------------------------------------------------
def clean_mask(mask: np.ndarray, cfg: ExtractorConfig) -> np.ndarray:
    """
    Remove speckle noise and bridge tiny gaps without destroying the silhouette
    of the stickers. We use a small open to drop isolated noise pixels and
    a slightly larger close to glue tiny holes inside a sticker together.
    If ``preserve_holes`` is True the close kernel is small enough to leave
    legitimate transparent windows alone.
    """
    out = mask
    if cfg.morph_open > 0:
        k = cv2.getStructuringElement(
            cv2.MORPH_ELLIPSE, (cfg.morph_open, cfg.morph_open)
        )
        out = cv2.morphologyEx(out, cv2.MORPH_OPEN, k)
    if cfg.morph_close > 0 and not cfg.preserve_holes:
        k = cv2.getStructuringElement(
            cv2.MORPH_ELLIPSE, (cfg.morph_close, cfg.morph_close)
        )
        out = cv2.morphologyEx(out, cv2.MORPH_CLOSE, k)
    return out


# ---------------------------------------------------------------------------
# Watershed splitting (optional)
# ---------------------------------------------------------------------------
def watershed_split_mask(foreground: np.ndarray, cfg: ExtractorConfig) -> np.ndarray:
    """
    Split touching stickers that ended up merged in a single connected
    component, using the distance transform + watershed trick.

    The input mask is modified in place conceptually: any component larger
    than ``watershed_min_area`` is replaced by a multi-region labelling, and
    the new labels are merged into the returned mask (still 0/255).
    """
    num, labels, stats, _ = cv2.connectedComponentsWithStats(
        foreground, connectivity=8
    )
    out = np.zeros_like(foreground)
    for label_id in range(1, num):
        area = stats[label_id, cv2.CC_STAT_AREA]
        if area < cfg.watershed_min_area:
            out[labels == label_id] = 255
            continue
        comp_mask = (labels == label_id).astype(np.uint8) * 255
        # Distance transform inside the component
        dist = cv2.distanceTransform(comp_mask, cv2.DIST_L2, 5)
        # Find local maxima as seeds
        coords = peak_local_maxima(
            dist, min_distance=cfg.watershed_min_distance
        )
        if len(coords) < 2:
            out[comp_mask > 0] = 255
            continue
        markers = np.zeros(comp_mask.shape, dtype=np.int32)
        for i, (y, x) in enumerate(coords, start=1):
            markers[y, x] = i
        markers = cv2.dilate(
            markers, np.ones((3, 3), np.uint8), iterations=1
        )
        # cv2.watershed treats 0 as unknown, >0 as a marker.
        ws = comp_mask.copy()
        cv2.watershed(ws, markers)
        # Each unique positive marker becomes its own sub-region.
        for sub_id in np.unique(markers):
            if sub_id <= 0:
                continue
            sub_mask = (markers == sub_id).astype(np.uint8) * 255
            if sub_mask.sum() < cfg.min_area:
                continue
            out = np.maximum(out, sub_mask)
    return out


def peak_local_maxima(dist: np.ndarray, min_distance: int) -> List[Tuple[int, int]]:
    """Return (y, x) coordinates of local maxima of the distance map."""
    # Dilate the distance map: a pixel is a peak if it equals its own
    # dilation, i.e. it is strictly the highest in its neighbourhood.
    dilated = cv2.dilate(dist, np.ones((min_distance * 2 + 1,) * 2, np.uint8))
    peaks = (dist == dilated) & (dist > 0)
    ys, xs = np.where(peaks)
    return list(zip(ys.tolist(), xs.tolist()))


# ---------------------------------------------------------------------------
# Component extraction
# ---------------------------------------------------------------------------
def extract_components(
    foreground: np.ndarray,
    img: np.ndarray,
    source: str,
    cfg: ExtractorConfig,
) -> List[ExtractedSticker]:
    """
    Find connected components in the foreground mask, filter by area, and
    return RGBA crops with padding applied.
    """
    h, w = foreground.shape[:2]
    num, labels, stats, _ = cv2.connectedComponentsWithStats(
        foreground, connectivity=8
    )

    # Make sure we have RGBA so the transparent background is preserved.
    if img.shape[2] == 4:
        bgra = img.copy()
    else:
        bgr = img[:, :, :3]
        a = np.full((h, w), 255, dtype=np.uint8)
        bgra = cv2.merge([bgr, a])

    stickers: List[ExtractedSticker] = []
    idx = 0
    for label_id in range(1, num):
        area = stats[label_id, cv2.CC_STAT_AREA]
        if area < cfg.min_area:
            continue
        x = stats[label_id, cv2.CC_STAT_LEFT]
        y = stats[label_id, cv2.CC_STAT_TOP]
        cw = stats[label_id, cv2.CC_STAT_WIDTH]
        ch = stats[label_id, cv2.CC_STAT_HEIGHT]

        x0 = max(0, x - cfg.padding)
        y0 = max(0, y - cfg.padding)
        x1 = min(w, x + cw + cfg.padding)
        y1 = min(h, y + ch + cfg.padding)

        crop = bgra[y0:y1, x0:x1].copy()
        # Zero out pixels that don't belong to this component in the crop
        local_mask = (labels[y0:y1, x0:x1] == label_id).astype(np.uint8) * 255
        # Keep original alpha if it was there, otherwise use component mask.
        if img.shape[2] == 4:
            local_alpha = crop[:, :, 3]
            new_alpha = np.minimum(local_alpha, local_mask)
            crop[:, :, 3] = new_alpha
        else:
            crop[:, :, 3] = local_mask

        stickers.append(
            ExtractedSticker(
                index=idx,
                image=crop,
                source=source,
                bbox=(int(x0), int(y0), int(x1 - x0), int(y1 - y0)),
                area=int(area),
            )
        )
        idx += 1

    return stickers


# ---------------------------------------------------------------------------
# Top-level pipeline
# ---------------------------------------------------------------------------
def process_image(
    image_path: Path,
    cfg: ExtractorConfig,
) -> List[ExtractedSticker]:
    """Run the full pipeline on a single image and return its stickers."""
    img = load_image(image_path)
    if img is None:
        return []

    h, w = img.shape[:2]
    if cfg.verbose:
        print(
            f"[info] {image_path.name}: {w}x{h}, "
            f"alpha={'yes' if img.shape[2] == 4 else 'no'}",
            file=sys.stderr,
        )

    foreground = build_foreground_mask(img, cfg)
    foreground = clean_mask(foreground, cfg)
    if cfg.use_watershed:
        foreground = watershed_split_mask(foreground, cfg)

    stickers = extract_components(foreground, img, image_path.name, cfg)
    if cfg.verbose:
        print(
            f"[info] {image_path.name}: found {len(stickers)} stickers",
            file=sys.stderr,
        )
    return stickers


# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------
def create_preview(bgra: np.ndarray, max_size: int = 256) -> np.ndarray:
    """Composite the RGBA sticker on a light-gray background and downscale."""
    bgr = bgra[:, :, :3]
    a = bgra[:, :, 3].astype(np.float32) / 255.0
    alpha = a[:, :, None]
    bg = np.full_like(bgr, 245, dtype=np.uint8)
    out = bgr.astype(np.float32) * alpha + bg.astype(np.float32) * (1.0 - alpha)
    out = out.clip(0, 255).astype(np.uint8)

    h, w = out.shape[:2]
    scale = min(1.0, max_size / max(h, w))
    if scale < 1.0:
        nw = max(1, int(w * scale))
        nh = max(1, int(h * scale))
        out = cv2.resize(out, (nw, nh), interpolation=cv2.INTER_AREA)
    return out


def process_directory(
    input_dir: Path,
    output_dir: Path,
    preview_dir: Path,
    manifest_path: Path,
    cfg: ExtractorConfig,
) -> dict:
    """Process every supported image in ``input_dir`` and write outputs."""
    output_dir.mkdir(parents=True, exist_ok=True)
    preview_dir.mkdir(parents=True, exist_ok=True)

    exts = {".png", ".jpg", ".jpeg", ".webp"}
    images = sorted(
        p for p in input_dir.iterdir()
        if p.is_file() and p.suffix.lower() in exts
    )
    if not images:
        raise RuntimeError(f"No supported images found in {input_dir}")

    started = time.time()
    all_stickers: List[ExtractedSticker] = []
    for img_path in images:
        print(f"[info] Processing {img_path.name}...", file=sys.stderr)
        all_stickers.extend(process_image(img_path, cfg))

    previews: List[dict] = []
    files: List[dict] = []
    for idx, sticker in enumerate(all_stickers):
        filename = f"sticker_{idx + 1:03d}.png"
        out_path = output_dir / filename
        # PNG, no recompression requested at the OpenCV level (we keep the
        # default which is lossless and the ZIP uses store mode in Node).
        cv2.imwrite(str(out_path), sticker.image)

        preview = create_preview(sticker.image)
        preview_name = f"sticker_{idx + 1:03d}_preview.png"
        cv2.imwrite(str(preview_dir / preview_name), preview)

        previews.append(
            {
                "id": idx,
                "filename": filename,
                "preview": preview_name,
                "width": int(sticker.image.shape[1]),
                "height": int(sticker.image.shape[0]),
                "source": sticker.source,
                "area": sticker.area,
            }
        )
        files.append(
            {
                "id": idx,
                "filename": filename,
                "size": out_path.stat().st_size,
            }
        )

    manifest = {
        "stickers": previews,
        "files": files,
        "total": len(previews),
        "sources": [p.name for p in images],
        "elapsed_seconds": round(time.time() - started, 3),
        "config": asdict(cfg),
    }
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"[info] Manifest written: {manifest_path}", file=sys.stderr)
    return manifest


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------
def build_config_from_args(args: argparse.Namespace) -> ExtractorConfig:
    return ExtractorConfig(
        bg_threshold=args.bg_threshold,
        min_area=args.min_area,
        padding=args.padding,
        morph_open=args.morph_open,
        morph_close=args.morph_close,
        use_watershed=args.use_watershed,
        watershed_min_area=args.watershed_min_area,
        watershed_min_distance=args.watershed_min_distance,
        preserve_holes=not args.fill_holes,
        verbose=True,
    )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Extract individual stickers from a sheet image."
    )
    parser.add_argument("--input", required=True,
                        help="Input directory with sheet images.")
    parser.add_argument("--output", required=True,
                        help="Output directory for sticker PNGs.")
    parser.add_argument("--preview", required=True,
                        help="Output directory for preview thumbnails.")
    parser.add_argument("--manifest", required=True,
                        help="Path where the JSON manifest will be written.")

    # Tunables. Defaults match ExtractorConfig.
    parser.add_argument("--bg-threshold", type=int, default=245,
                        help="White-ish threshold (0-255). Default: 245.")
    parser.add_argument("--min-area", type=int, default=500,
                        help="Minimum area in pixels. Default: 500.")
    parser.add_argument("--padding", type=int, default=20,
                        help="Padding in pixels around each sticker. Default: 20.")
    parser.add_argument("--morph-open", type=int, default=3,
                        help="Morphological open kernel. Default: 3.")
    parser.add_argument("--morph-close", type=int, default=5,
                        help="Morphological close kernel. Default: 5.")
    parser.add_argument("--fill-holes", action="store_true",
                        help="Close small holes inside stickers. Default: keep holes.")
    parser.add_argument("--use-watershed", action="store_true",
                        help="Try to split touching stickers with watershed.")
    parser.add_argument("--watershed-min-area", type=int, default=5000,
                        help="Only split components above this area.")
    parser.add_argument("--watershed-min-distance", type=int, default=30,
                        help="Min distance between watershed seeds (px).")

    args = parser.parse_args()
    cfg = build_config_from_args(args)

    try:
        process_directory(
            Path(args.input),
            Path(args.output),
            Path(args.preview),
            Path(args.manifest),
            cfg,
        )
    except Exception as exc:
        print(f"[error] {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
