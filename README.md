# Stickers Extractor

Localizador y recortador de stickers a partir de hojas PNG/JPG/WEBP. Detecta dónde está cada sticker, **dibuja un rectángulo a su alrededor** y exporta cada recorte como PNG.

**Importante:** los píxeles del interior del recorte nunca se tocan. El recorte contiene el sticker tal y como aparece en la hoja (incluyendo el fondo del rectángulo). Si quieres recortar al contorno exacto, activa "Recortar al contorno" en el panel de opciones.

```
StickersExtractor/
├── frontend/          # React + Vite + TypeScript SPA
├── backend/           # Node.js + Express + TypeScript API
├── python/            # OpenCV + NumPy detector
├── docker-compose.yml
└── README.md
```

## Cómo funciona

1. Subes una o varias hojas (PNG / JPG / JPEG / WEBP).
2. El backend Express guarda los archivos en una carpeta temporal con un `sessionId`.
3. Se invoca `python/sticker_extractor.py` con los parámetros del panel. El script:
   - **Construye una máscara de blobs** combinando tres señales (solo se usa para *localizar*, no para recortar):
     - Si la imagen tiene alpha → usa el alpha.
     - Píxeles "no blancos" (cuerpo del dibujo).
     - Bordes Canny (contornos finos, p.ej. línea blanca sobre fondo blanco).
     - Flood fill desde los bordes: lo que el flood *no* alcanza es contenido.
   - Redimensiona la imagen a `detectionMaxSide` si es muy grande, encuentra los bboxes y mapea las coordenadas de vuelta a la resolución original.
   - **Recorta un rectángulo con padding** sobre la imagen ORIGINAL. No aplica la máscara al recorte.
4. Cada recorte se guarda como `sticker_001.png`, `sticker_002.png`, … y se empaqueta en un ZIP (modo *store*, sin recomprimir).
5. La carpeta temporal se borra 60 s después de la descarga (con un GC de 30 min para sesiones abandonadas).

## Ejecutar

```bash
docker compose up --build
```

Abre <http://localhost:8080>.

```bash
docker compose down           # parar
docker compose down -v        # parar y borrar volumen temporal
```

## Parámetros

| Parámetro | Default | Qué hace |
| --------- | ------- | -------- |
| `bgThreshold` | 240 | Umbral "blanco" (0-255) para las imágenes sin alpha. |
| `minArea` | 1500 | Área mínima (px²) de un blob para ser considerado sticker. |
| `padding` | 20 | Píxeles de margen alrededor del bbox detectado. |
| `padNegative` | 0 | Píxeles que se recortan del bbox hacia ADENTRO. Útil cuando dos stickers casi se tocan y el bbox se come un trocito del vecino. Empieza con 5-10. |
| `mergeDilate` | 0 | Dilatación extra para unir píxeles sueltos en el mismo sticker. |
| `morphCloseSize` | 0 | Cierre morfológico aplicado a la máscara. 0 = desactivado. Si se come al vecino, déjalo en 0. |
| `detectionMaxSide` | 1600 | Lado mayor al que se reduce la imagen para localizar blobs (el recorte se hace a resolución original). |
| `trimToBlob` | off | Si está activo, transparenta el fondo del bbox (NO recomendado: puede comerse bordes del sticker). |

## API

| Método | Path | Descripción |
| ------ | ---- | ----------- |
| `GET`  | `/api/health` | Liveness. |
| `POST` | `/api/session` | Crea sesión. |
| `POST` | `/api/process/:sessionId` | Sube `files[]` + parámetros. Devuelve el manifest. |
| `GET`  | `/api/session/:sessionId/preview/:filename` | Vista previa PNG. |
| `GET`  | `/api/session/:sessionId/sticker/:filename` | PNG con padding. |
| `GET`  | `/api/session/:sessionId/zip` | Stream del ZIP. |
| `DELETE` | `/api/session/:sessionId` | Borra la sesión. |

## Limitaciones

- Dos stickers superpuestos se detectan como uno solo. Sube `mergeDilate=0` para minimizar fusiones accidentales.
- Imágenes con fondo de color no blanco pueden requerir ajustar `bgThreshold`.
- El recorte siempre es un rectángulo; el "Recortar al contorno" recorta la silueta solo si se activa y puede ser agresivo con los bordes.
