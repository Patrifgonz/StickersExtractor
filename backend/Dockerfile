# syntax=docker/dockerfile:1.6
# Backend image: Node.js + Python in the same container.
# Python is needed because the Node.js process spawns the sticker_extractor.py
# script for every upload.

FROM node:20-bookworm-slim AS node-base

# Install OS-level dependencies required by OpenCV headless.
RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 \
        python3-venv \
        python3-pip \
        libgl1 \
        libglib2.0-0 \
        ca-certificates \
        curl \
        git \
    && rm -rf /var/lib/apt/lists/*

# Make `python` resolve to python3 (the spawn() call uses `python3` by default,
# but this also helps ad-hoc debugging inside the container).
RUN ln -sf /usr/bin/python3 /usr/bin/python

# ---------------------------------------------------------------------------
# Python dependencies in a virtual environment
# ---------------------------------------------------------------------------
FROM node-base AS python-deps
WORKDIR /opt/python
COPY python/requirements.txt ./requirements.txt
RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir --upgrade pip \
    && /opt/venv/bin/pip install --no-cache-dir -r requirements.txt
ENV PATH="/opt/venv/bin:${PATH}"

# ---------------------------------------------------------------------------
# Backend (TypeScript) build + production deps
# ---------------------------------------------------------------------------
FROM python-deps AS backend-build
WORKDIR /app
COPY backend/package.json backend/package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build

# ---------------------------------------------------------------------------
# Runtime image
# ---------------------------------------------------------------------------
FROM python-deps AS backend-runtime
WORKDIR /app
ENV NODE_ENV=production \
    PYTHON_BIN=/opt/venv/bin/python \
    PYTHONUNBUFFERED=1 \
    PORT=4000

# Copy the compiled backend and install only production deps.
COPY backend/package.json backend/package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund

COPY --from=backend-build /app/dist ./dist
COPY python/ ./scripts/

# Make sure the script path matches where the Node code expects it.
ENV STICKER_SCRIPT_PATH=/app/scripts/sticker_extractor.py \
    PYTHON_DIR=/app/scripts

EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD curl -fsS http://localhost:4000/api/health || exit 1

CMD ["node", "dist/server.js"]
