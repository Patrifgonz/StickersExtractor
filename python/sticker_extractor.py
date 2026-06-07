"""
Sticker Sheet Splitter
======================
Localiza cada sticker en una hoja y recorta un rectangulo a su alrededor.
NO modifica los pixeles del interior: cada sticker sale tal cual aparece en
la hoja, dentro de un bbox con padding.

Deteccion de blobs (solo para localizar; no se aplica al recorte):

  - Si la imagen trae canal alpha, los blobs son las zonas con alpha > 0.
  - Si no trae alpha, se hace flood fill desde los bordes sobre los pixeles
    "candidatos a fondo" (pixeles cuasi-blancos) y se considera blob todo
    lo que el flood NO puede alcanzar. Asi, los blancos internos del
    sticker (ojos, nubes, brillos) no se eliminan, solo se usan para
    identificar donde esta el sticker.
  - Ademas, se hace una limpieza con un blur gaussiano + umbral para
    detectar formas solidas. Esto cubre imagenes con fondo coloreado que
    no sea blanco.

El recorte final siempre se hace sobre la imagen ORIGINAL. El alpha se
preserva si existia; si no existia, se deja BGR sin tocar.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import List, Optional, Tuple

import cv2
import numpy as np


# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------
@dataclass
class SplitterConfig:
    """Parametros ajustables. Defaults pensados para laminas kawaii."""

    # Padding alrededor del bbox de cada sticker (pixeles).
    padding: int = 20

    # Margen NEGATIVO: recorta el bbox hacia adentro N pixeles en cada
    # lado. Util cuando dos stickers estan casi pegados y el bbox se
    # come un trocito del vecino. Por defecto 0 (no recorta).
    pad_negative: int = 0

    # Area minima en pixeles para que un blob sea considerado sticker.
    min_area: int = 1500

    # Umbral para "blanco" en imagenes sin alpha (0-255). Solo se usa para
    # construir la mascara de localizacion, NO se aplica al recorte.
    bg_threshold: int = 240

    # Tamaño del kernel gaussiano para la deteccion de bordes por diferencia.
    blur_ksize: int = 5

    # Tamaño maximo de la imagen (lado mayor) para hacer la deteccion de
    # contornos. Si la imagen es mas grande se redimensiona solo para
    # localizar blobs; el recorte se hace a resolucion original.
    detection_max_side: int = 1600

    # Dilatacion extra para fusionar pixeles sueltos en un mismo sticker.
    # 0 = desactivado. Pensado para laminas con ruido JPEG.
    merge_dilate: int = 0

    # Tamano del kernel de cierre morfológico aplicado a la máscara de
    # blobs. 0 = desactivado. Si hay stickers casi pegados, dejar en 0
    # para no expandir el blob y comerse al vecino.
    morph_close_size: int = 0

    # Recortar con fondo transparente (alpha=0 fuera del blob) o dejar
    # el fondo del bbox tal cual esta. Por defecto: dejar el fondo.
    trim_to_blob: bool = False

    verbose: bool = True


# ---------------------------------------------------------------------------
# Deteccion
# ---------------------------------------------------------------------------
def build_blob_mask(img: np.ndarray, cfg: SplitterConfig) -> np.ndarray:
    """
    Devuelve una mascara 0/255 donde 255 = "este pixel pertenece a un
    sticker" (usado SOLO para localizar blobs, no para recortar).
    """
    h, w = img.shape[:2]

    if img.shape[2] == 4:
        # Confiamos en el alpha existente.
        alpha = img[:, :, 3]
        return (alpha > 8).astype(np.uint8) * 255

    bgr = img[:, :, :3]

    # 1) Deteccion por "no blanco": pixeles que no son cuasi-blancos son
    #    parte de un sticker. Esto detecta el "cuerpo" del dibujo.
    not_white = np.any(bgr < cfg.bg_threshold, axis=2).astype(np.uint8) * 255

    # 2) Deteccion por bordes: gradient + umbral. Captura los contornos
    #    aunque el interior del sticker sea del mismo color que el fondo.
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    gray_blur = cv2.GaussianBlur(
        gray, (cfg.blur_ksize | 1, cfg.blur_ksize | 1), 0
    )
    edges = cv2.Canny(gray_blur, 40, 120)

    # 3) Deteccion por flood fill desde los bordes: lo que el flood NO
    #    alcanza es "contenido", no fondo. Esto rescata stickers con
    #    bordes delgados sobre fondo blanco.
    whiteish = np.all(bgr > cfg.bg_threshold, axis=2).astype(np.uint8) * 255
    background = flood_fill_background((h, w), whiteish)
    not_background = (background == 0).astype(np.uint8) * 255

    # Combinar las tres señales. "not_white" cubre el cuerpo solido,
    # "edges" cubre los contornos finos, "not_background" rescata formas
    # completamente blancas rodeadas de color.
    combined = cv2.bitwise_or(not_white, edges)
    combined = cv2.bitwise_or(combined, not_background)

    # Cerrar huecos pequenos para que un sticker sea un unico blob.
    # Solo se aplica si morph_close_size > 0, porque puede expandir el
    # blob y comerse un sticker casi pegado.
    if cfg.morph_close_size > 0:
        k = cv2.getStructuringElement(
            cv2.MORPH_ELLIPSE, (cfg.morph_close_size, cfg.morph_close_size)
        )
        combined = cv2.morphologyEx(combined, cv2.MORPH_CLOSE, k)

    if cfg.merge_dilate > 0:
        kd = cv2.getStructuringElement(
            cv2.MORPH_ELLIPSE, (cfg.merge_dilate, cfg.merge_dilate)
        )
        combined = cv2.dilate(combined, kd, iterations=1)

    return combined


def flood_fill_background(
    shape: Tuple[int, int], whiteish: np.ndarray
) -> np.ndarray:
    """
    Marca como fondo (255) los pixeles cuasi-blancos alcanzables desde
    los 4 bordes. Pinta en su sitio con 128 para no pisar la mascara.
    """
    h, w = shape
    ff_input = whiteish.copy()
    ff_mask = np.zeros((h + 2, w + 2), dtype=np.uint8)
    background = np.zeros((h, w), dtype=np.uint8)

    seeds: List[Tuple[int, int]] = []
    for x in range(w):
        seeds.append((x, 0))
        seeds.append((x, h - 1))
    for y in range(h):
        seeds.append((0, y))
        seeds.append((w - 1, y))

    for sx, sy in seeds:
        if ff_input[sy, sx] == 0 or background[sy, sx] != 0:
            continue
        ff_mask.fill(0)
        cv2.floodFill(
            ff_input, ff_mask, (sx, sy), 128,
            loDiff=(1, 1, 1), upDiff=(255, 255, 255)
        )
        background = np.maximum(background, ff_mask[1:-1, 1:-1])

    return background


# ---------------------------------------------------------------------------
# Localizacion de blobs
# ---------------------------------------------------------------------------
@dataclass
class Blob:
    x: int
    y: int
    w: int
    h: int
    area: int


def find_blobs(mask: np.ndarray, cfg: SplitterConfig) -> List[Blob]:
    """Encuentra blobs en la mascara, descartando los demasiado pequenos."""
    # connectedComponentsWithStats es mas rapido y robusto que findContours
    # para blobs solidos. Para formas huecas (anillos, letras con agujeros)
    # usamos ambos enfoques y unimos los bboxes.
    blobs: List[Blob] = []

    num, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    seen_boxes: List[Tuple[int, int, int, int]] = []
    for label_id in range(1, num):
        area = int(stats[label_id, cv2.CC_STAT_AREA])
        if area < cfg.min_area:
            continue
        x = int(stats[label_id, cv2.CC_STAT_LEFT])
        y = int(stats[label_id, cv2.CC_STAT_TOP])
        w = int(stats[label_id, cv2.CC_STAT_WIDTH])
        h = int(stats[label_id, cv2.CC_STAT_HEIGHT])
        blobs.append(Blob(x, y, w, h, area))
        seen_boxes.append((x, y, x + w, y + h))

    # Para los blobs huecos, findContours con RETR_EXTERNAL da el bounding
    # box del contorno externo, que es lo que el usuario quiere recortar.
    contours, _ = cv2.findContours(
        mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
    )
    for cnt in contours:
        if cv2.contourArea(cnt) < cfg.min_area:
            continue
        x, y, w, h = cv2.boundingRect(cnt)
        # Si no esta ya cubierto por un blob existente, agregalo.
        if not _overlaps((x, y, x + w, y + h), seen_boxes, iou_threshold=0.5):
            blobs.append(Blob(x, y, w, h, int(cv2.contourArea(cnt))))
            seen_boxes.append((x, y, x + w, y + h))

    # Orden estable: arriba-izquierda primero.
    blobs.sort(key=lambda b: (b.y, b.x))
    return blobs


def _overlaps(
    box: Tuple[int, int, int, int],
    existing: List[Tuple[int, int, int, int]],
    iou_threshold: float,
) -> bool:
    bx0, by0, bx1, by1 = box
    for ex0, ey0, ex1, ey1 in existing:
        ix0, iy0 = max(bx0, ex0), max(by0, ey0)
        ix1, iy1 = min(bx1, ex1), min(by1, ey1)
        iw, ih = max(0, ix1 - ix0), max(0, iy1 - iy0)
        inter = iw * ih
        if inter == 0:
            continue
        a = (bx1 - bx0) * (by1 - by0)
        b = (ex1 - ex0) * (ey1 - ey0)
        union = a + b - inter
        if union > 0 and (inter / union) >= iou_threshold:
            return True
    return False


# ---------------------------------------------------------------------------
# Recorte (NO toca los pixeles del interior)
# ---------------------------------------------------------------------------
@dataclass
class ExtractedSticker:
    index: int
    image: np.ndarray  # BGRA (puede que alpha valga 255 en todo el bbox)
    source: str
    bbox: Tuple[int, int, int, int]
    area: int
    has_hole: bool


def crop_around_blobs(
    img: np.ndarray,
    mask_full: np.ndarray,
    blobs: List[Blob],
    cfg: SplitterConfig,
) -> List[ExtractedSticker]:
    """
    Recorta cada blob con padding, partiendo de la imagen ORIGINAL. Por
    defecto NO se aplica la mascara: el sticker sale entero dentro de
    un rectangulo. Si ``cfg.trim_to_blob`` es True se aplica la mascara
    solo a los pixeles exteriores al blob (alpha=0 fuera), pero el
    interior queda intacto.
    """
    h, w = img.shape[:2]
    has_alpha = img.shape[2] == 4
    if has_alpha:
        bgra = img
    else:
        bgr = img[:, :, :3]
        a = np.full((h, w), 255, dtype=np.uint8)
        bgra = cv2.merge([bgr, a])

    out: List[ExtractedSticker] = []
    for idx, blob in enumerate(blobs):
        # pad_negative recorta el bbox hacia adentro: util cuando dos
        # stickers casi se tocan y el bbox incluye un trocito del vecino.
        inner = max(0, cfg.pad_negative)
        outer = max(0, cfg.padding)
        x0 = max(0, blob.x + inner - outer)
        y0 = max(0, blob.y + inner - outer)
        x1 = min(w, blob.x + blob.w - inner + outer)
        y1 = min(h, blob.y + blob.h - inner + outer)

        crop = bgra[y0:y1, x0:x1].copy()

        has_hole = False
        if cfg.trim_to_blob:
            # Solo transparentar lo que esta FUERA del blob en el bbox.
            local_mask = mask_full[y0:y1, x0:x1]
            if has_alpha:
                original_alpha = bgra[y0:y1, x0:x1, 3]
                # Donde la mascara dice "no es blob" y el alpha ya era
                # transparente, mantenemos transparente. Donde dice "no es
                # blob" pero el alpha era opaco, lo respetamos si es
                # claramente interno (cero) o lo transparentamos.
                exterior = (local_mask == 0)
                interior_transparent = original_alpha < 8
                new_alpha = original_alpha.copy()
                new_alpha[exterior & ~interior_transparent] = 0
                crop[:, :, 3] = new_alpha
                has_hole = bool(interior_transparent.sum() > 0)
            else:
                crop[:, :, 3] = local_mask
                has_hole = bool((local_mask == 0).sum() > 0)

        out.append(
            ExtractedSticker(
                index=idx,
                image=crop,
                source="",
                bbox=(int(x0), int(y0), int(x1 - x0), int(y1 - y0)),
                area=blob.area,
                has_hole=has_hole,
            )
        )
    return out


# ---------------------------------------------------------------------------
# Pipeline
# ---------------------------------------------------------------------------
def process_image(
    image_path: Path,
    cfg: SplitterConfig,
) -> List[ExtractedSticker]:
    """Detecta y recorta todos los stickers de una imagen."""
    img = cv2.imread(str(image_path), cv2.IMREAD_UNCHANGED)
    if img is None:
        print(f"[error] Could not read {image_path}", file=sys.stderr)
        return []

    if img.ndim == 2:
        img = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)

    h, w = img.shape[:2]
    if cfg.verbose:
        print(
            f"[info] {image_path.name}: {w}x{h}, "
            f"alpha={'yes' if img.shape[2] == 4 else 'no'}",
            file=sys.stderr,
        )

    # Redimensionar solo para deteccion si la imagen es muy grande.
    scale = 1.0
    work = img
    if max(h, w) > cfg.detection_max_side:
        scale = cfg.detection_max_side / float(max(h, w))
        nw, nh = max(1, int(w * scale)), max(1, int(h * scale))
        if img.shape[2] == 4:
            work = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_AREA)
        else:
            work = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_AREA)

    mask = build_blob_mask(work, cfg)
    if scale != 1.0:
        mask = cv2.resize(
            mask, (w, h), interpolation=cv2.INTER_NEAREST
        )

    blobs = find_blobs(mask, cfg)
    if cfg.verbose:
        print(
            f"[info] {image_path.name}: detected {len(blobs)} sticker(s)",
            file=sys.stderr,
        )

    stickers = crop_around_blobs(img, mask, blobs, cfg)
    for s in stickers:
        s.source = image_path.name
    return stickers


# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------
def create_preview(bgra: np.ndarray, max_size: int = 256) -> np.ndarray:
    bgr = bgra[:, :, :3]
    a = bgra[:, :, 3].astype(np.float32) / 255.0
    alpha = a[:, :, None]
    bg = np.full_like(bgr, 245, dtype=np.uint8)
    out = bgr.astype(np.float32) * alpha + bg.astype(np.float32) * (1.0 - alpha)
    out = out.clip(0, 255).astype(np.uint8)

    h, w = out.shape[:2]
    s = min(1.0, max_size / max(h, w))
    if s < 1.0:
        out = cv2.resize(
            out, (max(1, int(w * s)), max(1, int(h * s))),
            interpolation=cv2.INTER_AREA
        )
    return out


def process_directory(
    input_dir: Path,
    output_dir: Path,
    preview_dir: Path,
    manifest_path: Path,
    cfg: SplitterConfig,
) -> dict:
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
        all_stickers.extend(process_image(img_path, cfg))

    previews: List[dict] = []
    files: List[dict] = []
    for idx, sticker in enumerate(all_stickers):
        filename = f"sticker_{idx + 1:03d}.png"
        out_path = output_dir / filename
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
                "has_hole": sticker.has_hole,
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
def main() -> int:
    parser = argparse.ArgumentParser(
        description="Split a sticker sheet by detecting and cropping around each sticker."
    )
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--preview", required=True)
    parser.add_argument("--manifest", required=True)

    parser.add_argument("--padding", type=int, default=20)
    parser.add_argument("--pad-negative", type=int, default=0)
    parser.add_argument("--min-area", type=int, default=1500)
    parser.add_argument("--bg-threshold", type=int, default=240)
    parser.add_argument("--blur-ksize", type=int, default=5)
    parser.add_argument("--detection-max-side", type=int, default=1600)
    parser.add_argument("--merge-dilate", type=int, default=0)
    parser.add_argument("--morph-close-size", type=int, default=0)
    parser.add_argument(
        "--trim-to-blob", action="store_true",
        help="Transparentar pixeles fuera del blob dentro del bbox."
    )

    args = parser.parse_args()
    cfg = SplitterConfig(
        padding=args.padding,
        pad_negative=args.pad_negative,
        min_area=args.min_area,
        bg_threshold=args.bg_threshold,
        blur_ksize=args.blur_ksize,
        detection_max_side=args.detection_max_side,
        merge_dilate=args.merge_dilate,
        morph_close_size=args.morph_close_size,
        trim_to_blob=args.trim_to_blob,
    )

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
