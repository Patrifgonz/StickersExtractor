# Stickers Extractor

A small, fully local web app that turns sticker sheets into individual transparent PNGs.

```
StickersExtractor/
├── frontend/          # React + Vite + TypeScript SPA
├── backend/           # Node.js + Express + TypeScript API
├── python/            # OpenCV + NumPy image processing module
├── docker-compose.yml
└── README.md
```

## What it does

1. The user drags one or more sticker sheets (PNG / JPG / JPEG / WEBP) into the UI.
2. The frontend uploads them to the Express backend, which stores them in a temporary directory keyed by a session id.
3. The backend spawns `python/sticker_extractor.py` for that session. The script:
   - If the image has an alpha channel, uses it as the sticker mask.
   - Otherwise, detects the background with **flood fill from the image borders** over the "white-ish" pixels only. Anything that the flood can reach is treated as background; white pixels that are *enclosed* inside a sticker (eyes, clouds, reflections, white clothing, text, etc.) are **preserved**.
   - Cleans the mask with morphological open/close to remove speckle noise without destroying legitimate transparent windows inside the sticker.
   - Runs connected components, filters by area, expands each bbox with padding and exports one transparent PNG per sticker (`sticker_001.png`, …).
   - Optionally, applies a distance-transform watershed pass to split touching stickers that ended up merged in a single component (opt-in because kawaii / planner sheets often have legitimate white gaps).
4. The backend zips the stickers with `archiver` (store mode, no recompression) and streams the ZIP to the browser.
5. The temporary directory is removed automatically 60 s after the download finishes (and a 30-min GC sweeps abandoned sessions).

The frontend never calls Python directly — it only talks to the Node API. Python is a black-box CLI invoked with `child_process.spawn`.

## Running it

You only need Docker (Compose v2):

```bash
docker compose up --build
```

Then open <http://localhost:8080>.

To stop the stack:

```bash
docker compose down
```

Uploaded images and generated stickers live in the `temp-data` named volume. To wipe it:

```bash
docker compose down -v
```

## Local development (without Docker)

```bash
# Backend (needs Python 3.10+ with the packages from python/requirements.txt)
cd backend
npm install
npm run dev          # ts-node-dev on :4000

# Frontend (separate terminal)
cd frontend
npm install
npm run dev          # Vite on :5173, proxies /api to :4000
```

Override the script location with `STICKER_SCRIPT_PATH` if needed.

## Tunable parameters

Open the "Ajustes de detección" panel in the UI to tweak:

| Parameter | Default | What it does |
| --------- | ------- | ------------ |
| `bgThreshold` | 245 | All three RGB channels must be > this value for a pixel to be considered "white-ish" background. Higher = stricter. |
| `minArea` | 500 | Components below this pixel area are discarded as noise. |
| `padding` | 20 | Transparent margin around each cropped sticker, in pixels. |
| `morphOpen` | 3 | Size of the morphological open kernel used to remove speckle noise. |
| `morphClose` | 5 | Size of the morphological close kernel used to bridge tiny gaps (only applied when "Rellenar huecos" is on). |
| `fillHoles` | off | When on, the close pass glues small holes inside a sticker. When off (default), legitimate transparent windows are preserved. |
| `useWatershed` | off | When on, large merged components are split using distance-transform watershed. |
| `watershedMinArea` | 5000 | Only run watershed on components above this area. |
| `watershedMinDistance` | 30 | Minimum distance between watershed seeds, in pixels. |

Every field is sent as a multipart form field to `POST /api/process/:sessionId` and forwarded to the Python CLI as `--bg-threshold`, `--min-area`, etc.

## Quality choices

- **No resolution loss.** The detector crops the original image at full DPI. The ZIP is built with `zlib.level = 0` (store), so PNGs are not re-encoded.
- **Transparent windows inside stickers are preserved.** A sticker that legitimately has a hole (a donut, the inside of an "O"…) keeps that hole. Turn on "Rellenar huecos" if you'd rather close them.
- **Conservative over inclusive.** When in doubt the algorithm keeps the bbox slightly larger instead of trimming white parts of the design.
- **No ML models, no cloud calls.** Only OpenCV (`opencv-python-headless`) and NumPy.

## API reference

| Method | Path | Description |
| ------ | ---- | ----------- |
| `GET`  | `/api/health` | Liveness probe. |
| `POST` | `/api/session` | Create a new processing session, returns `{ sessionId }`. |
| `POST` | `/api/process/:sessionId` | Multipart upload of `files[]` plus tunables as form fields. Returns the manifest. |
| `GET`  | `/api/session/:sessionId/preview/:filename` | Preview PNG (composited on a light gray background). |
| `GET`  | `/api/session/:sessionId/sticker/:filename` | Raw PNG with transparency. |
| `GET`  | `/api/session/:sessionId/zip` | Streams the ZIP and schedules cleanup. |
| `DELETE` | `/api/session/:sessionId` | Force-remove a session. |

## Limitations

- Watershed can over-split kawaii designs that have intentional white gaps. Keep it off unless two stickers are clearly merged.
- The flood fill assumes the background is white-ish. For coloured backgrounds the threshold is harder to tune — a future improvement is to sample the background colour from the corners directly.
- No GPU. Processing is CPU-only.
