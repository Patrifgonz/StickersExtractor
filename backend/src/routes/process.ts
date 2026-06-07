import { Router, Request, Response } from "express";
import * as fs from "fs";
import * as path from "path";
import archiver from "archiver";
import multer from "multer";
import { customAlphabet } from "nanoid";
import { runExtractor } from "../services/pythonService";
import { ExtractorOptions, SessionInfo, DEFAULT_OPTIONS } from "../types";

const router = Router();
const nano = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 12);

const TEMP_ROOT = path.resolve(
  process.env.TEMP_DIR || path.join(__dirname, "..", "..", "temp")
);

fs.mkdirSync(TEMP_ROOT, { recursive: true });

// ---------------------------------------------------------------------------
// In-memory session registry.
// ---------------------------------------------------------------------------
const sessions = new Map<string, SessionInfo>();

function sessionDir(id: string) {
  return path.join(TEMP_ROOT, id);
}

function removeSession(id: string) {
  const info = sessions.get(id);
  sessions.delete(id);
  const dir = sessionDir(id);
  fs.rm(dir, { recursive: true, force: true }, (err) => {
    if (err) {
      // eslint-disable-next-line no-console
      console.warn(`[warn] could not remove ${dir}: ${err.message}`);
    }
  });
  return info;
}

const SESSION_TTL_MS = 30 * 60 * 1000;
setInterval(() => {
  const now = Date.now();
  for (const [id, info] of sessions) {
    if (now - info.createdAt > SESSION_TTL_MS) {
      // eslint-disable-next-line no-console
      console.log(`[gc] removing expired session ${id}`);
      removeSession(id);
    }
  }
}, 60 * 1000).unref();

// ---------------------------------------------------------------------------
// Multer storage: each session gets its own subdirectory.
// ---------------------------------------------------------------------------
const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const id = (req as Request & { sessionId?: string }).sessionId;
    if (!id) return cb(new Error("missing session id"), "");
    const dir = path.join(sessionDir(id), "input");
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const safe = file.originalname.replace(/[^\w.\-]+/g, "_");
    cb(null, `${Date.now()}_${safe}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024, files: 20 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if ([".png", ".jpg", ".jpeg", ".webp"].includes(ext)) cb(null, true);
    else cb(new Error(`Unsupported file type: ${ext}`));
  },
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
/**
 * Coerce a string|number|undefined coming from a form field into a sane
 * integer. Falls back to ``defaultValue`` on bad input.
 */
function parseIntField(
  value: unknown,
  defaultValue: number,
  min: number,
  max: number
): number {
  if (value === undefined || value === null || value === "") return defaultValue;
  const n = typeof value === "string" ? parseInt(value, 10) : Number(value);
  if (!Number.isFinite(n)) return defaultValue;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function parseBoolField(value: unknown, defaultValue: boolean): boolean {
  if (value === undefined || value === null || value === "") return defaultValue;
  if (typeof value === "boolean") return value;
  const s = String(value).toLowerCase();
  if (s === "true" || s === "1" || s === "yes" || s === "on") return true;
  if (s === "false" || s === "0" || s === "no" || s === "off") return false;
  return defaultValue;
}

/**
 * Build an ExtractorOptions object from a multipart form body. Any field
 * that is not present keeps the default. This makes the API backwards
 * compatible with clients that don't know about the new knobs.
 */
function optionsFromBody(body: Request["body"]): ExtractorOptions {
  return {
    bgThreshold: parseIntField(body.bgThreshold, DEFAULT_OPTIONS.bgThreshold, 0, 255),
    minArea: parseIntField(body.minArea, DEFAULT_OPTIONS.minArea, 0, 10_000_000),
    padding: parseIntField(body.padding, DEFAULT_OPTIONS.padding, 0, 200),
    morphOpen: parseIntField(body.morphOpen, DEFAULT_OPTIONS.morphOpen, 0, 31),
    morphClose: parseIntField(body.morphClose, DEFAULT_OPTIONS.morphClose, 0, 31),
    fillHoles: parseBoolField(body.fillHoles, DEFAULT_OPTIONS.fillHoles),
    useWatershed: parseBoolField(body.useWatershed, DEFAULT_OPTIONS.useWatershed),
    watershedMinArea: parseIntField(
      body.watershedMinArea,
      DEFAULT_OPTIONS.watershedMinArea,
      0,
      10_000_000
    ),
    watershedMinDistance: parseIntField(
      body.watershedMinDistance,
      DEFAULT_OPTIONS.watershedMinDistance,
      3,
      500
    ),
  };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

router.post("/session", (_req: Request, res: Response) => {
  const id = nano();
  const info: SessionInfo = {
    id,
    createdAt: Date.now(),
    fileCount: 0,
    stickerCount: 0,
    done: false,
    downloaded: false,
    options: DEFAULT_OPTIONS,
  };
  sessions.set(id, info);
  fs.mkdirSync(sessionDir(id), { recursive: true });
  res.json({ sessionId: id });
});

router.post(
  "/process/:sessionId",
  (req: Request, res: Response, next) => {
    (req as Request & { sessionId?: string }).sessionId = req.params.sessionId;
    next();
  },
  upload.array("files", 20),
  async (req: Request, res: Response) => {
    const sessionId = req.params.sessionId;
    const info = sessions.get(sessionId);
    if (!info) {
      res.status(404).json({ error: "Unknown session" });
      return;
    }
    if (info.done) {
      res.status(409).json({ error: "Session already processed" });
      return;
    }

    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) {
      res.status(400).json({ error: "No files uploaded" });
      return;
    }
    info.fileCount = files.length;
    info.options = optionsFromBody(req.body);

    const inputDir = path.join(sessionDir(sessionId), "input");
    const outputDir = path.join(sessionDir(sessionId), "stickers");
    const previewDir = path.join(sessionDir(sessionId), "preview");
    const manifestPath = path.join(sessionDir(sessionId), "manifest.json");

    try {
      const result = await runExtractor({
        inputDir,
        outputDir,
        previewDir,
        manifestPath,
        options: info.options,
      });
      info.stickerCount = result.manifest.total;
      info.done = true;

      const base = `/api/session/${sessionId}`;
      res.json({
        sessionId,
        total: result.manifest.total,
        sources: result.manifest.sources,
        elapsedSeconds: result.manifest.elapsed_seconds,
        options: info.options,
        config: result.manifest.config,
        stickers: result.manifest.stickers.map((s) => ({
          ...s,
          previewUrl: `${base}/preview/${encodeURIComponent(s.preview)}`,
          downloadUrl: `${base}/sticker/${encodeURIComponent(s.filename)}`,
        })),
      });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("[process] failed:", err);
      res.status(500).json({
        error: (err as Error).message || "Processing failed",
      });
    }
  }
);

router.get("/session/:sessionId/preview/:filename", (req, res) => {
  const sessionId = req.params.sessionId;
  const filename = req.params.filename;
  if (!sessions.has(sessionId)) {
    res.status(404).json({ error: "Unknown session" });
    return;
  }
  const file = path.join(sessionDir(sessionId), "preview", filename);
  if (!file.startsWith(sessionDir(sessionId)) || !fs.existsSync(file)) {
    res.status(404).json({ error: "Preview not found" });
    return;
  }
  res.sendFile(file);
});

router.get("/session/:sessionId/sticker/:filename", (req, res) => {
  const sessionId = req.params.sessionId;
  const filename = req.params.filename;
  if (!sessions.has(sessionId)) {
    res.status(404).json({ error: "Unknown session" });
    return;
  }
  const file = path.join(sessionDir(sessionId), "stickers", filename);
  if (!file.startsWith(sessionDir(sessionId)) || !fs.existsSync(file)) {
    res.status(404).json({ error: "Sticker not found" });
    return;
  }
  res.sendFile(file);
});

router.get("/session/:sessionId/zip", (req, res) => {
  const sessionId = req.params.sessionId;
  const info = sessions.get(sessionId);
  if (!info) {
    res.status(404).json({ error: "Unknown session" });
    return;
  }
  if (!info.done) {
    res.status(409).json({ error: "Session not ready" });
    return;
  }

  const stickersDir = path.join(sessionDir(sessionId), "stickers");
  if (!fs.existsSync(stickersDir)) {
    res.status(404).json({ error: "Stickers missing" });
    return;
  }

  res.setHeader("Content-Type", "application/zip");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="stickers_${sessionId}.zip"`
  );

  const archive = archiver("zip", { zlib: { level: 0 } });
  archive.on("warning", (err) => {
    // eslint-disable-next-line no-console
    console.warn("[zip] warning:", err);
  });
  archive.on("error", (err) => {
    // eslint-disable-next-line no-console
    console.error("[zip] error:", err);
    res.end();
  });
  res.on("close", () => {
    info.downloaded = true;
    setTimeout(() => removeSession(sessionId), 60 * 1000).unref();
  });

  archive.pipe(res);
  archive.directory(stickersDir, false);
  archive.finalize();
});

router.delete("/session/:sessionId", (req, res) => {
  const sessionId = req.params.sessionId;
  if (!sessions.has(sessionId)) {
    res.status(404).json({ error: "Unknown session" });
    return;
  }
  removeSession(sessionId);
  res.json({ ok: true });
});

export default router;
