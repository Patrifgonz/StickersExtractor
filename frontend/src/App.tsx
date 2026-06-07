import { useCallback, useMemo, useState } from "react";
import FileUploader from "./components/FileUploader";
import OptionsPanel from "./components/OptionsPanel";
import ProgressBar from "./components/ProgressBar";
import StickerGrid from "./components/StickerGrid";
import {
  DEFAULT_OPTIONS,
  ExtractorOptions,
  ProcessResponse,
  Sticker,
} from "./types";

const ACCEPTED = /\.(png|jpe?g|webp)$/i;

type Status = "idle" | "uploading" | "processing" | "done" | "error";

export default function App() {
  const [files, setFiles] = useState<File[]>([]);
  const [options, setOptions] = useState<ExtractorOptions>(DEFAULT_OPTIONS);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState<number | null>(null);
  const [progress, setProgress] = useState<number | undefined>(undefined);

  const validFiles = useMemo(
    () => files.filter((f) => ACCEPTED.test(f.name)),
    [files]
  );

  const addFiles = useCallback((incoming: File[]) => {
    setFiles((prev) => [...prev, ...incoming]);
    setError(null);
  }, []);

  const removeAt = useCallback((i: number) => {
    setFiles((prev) => prev.filter((_, idx) => idx !== i));
  }, []);

  const clearFiles = useCallback(() => {
    setFiles([]);
    setStickers([]);
    setSessionId(null);
    setElapsed(null);
    setStatus("idle");
    setError(null);
    setProgress(undefined);
  }, []);

  const process = useCallback(async () => {
    if (validFiles.length === 0) {
      setError("Selecciona al menos una imagen válida.");
      return;
    }
    setError(null);
    setStickers([]);
    setElapsed(null);
    setProgress(0);

    try {
      setStatus("uploading");
      const sessionRes = await fetch("/api/session", { method: "POST" });
      if (!sessionRes.ok) throw new Error("No se pudo crear la sesión");
      const sessionData = (await sessionRes.json()) as { sessionId: string };
      setSessionId(sessionData.sessionId);

      const data = await uploadWithProgress(
        `/api/process/${sessionData.sessionId}`,
        validFiles,
        options,
        (p) => setProgress(p * 0.4)
      );

      setStatus("processing");
      setProgress(0.5);

      const result = data as ProcessResponse;
      setStickers(result.stickers);
      setSessionId(result.sessionId);
      setElapsed(result.elapsedSeconds);
      setProgress(1);
      setStatus("done");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Error desconocido";
      setError(msg);
      setStatus("error");
    }
  }, [validFiles, options]);

  const downloadZip = useCallback(() => {
    if (!sessionId) return;
    window.location.href = `/api/session/${sessionId}/zip`;
  }, [sessionId]);

  const isBusy = status === "uploading" || status === "processing";

  return (
    <div className="app">
      <header className="app__head">
        <div className="brand">
          <div className="brand__logo" aria-hidden>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none"
              stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
              strokeLinejoin="round">
              <path d="M20 12a8 8 0 1 1-3.5-6.6" />
              <path d="m20 4-1.5 5.5L24 8" />
            </svg>
          </div>
          <div>
            <h1>Stickers Extractor</h1>
            <p className="brand__sub">
              Sube láminas → recibe stickers PNG con fondo transparente
            </p>
          </div>
        </div>
      </header>

      <main className="app__main">
        <section className="card">
          <FileUploader
            files={files}
            onFilesAdded={addFiles}
            onRemove={removeAt}
            onClear={clearFiles}
            disabled={isBusy}
          />

          <OptionsPanel
            options={options}
            onChange={setOptions}
            disabled={isBusy}
          />

          <div className="actions">
            <button
              type="button"
              className="btn btn--primary"
              onClick={process}
              disabled={validFiles.length === 0 || isBusy}
            >
              {status === "uploading"
                ? "Subiendo…"
                : status === "processing"
                ? "Procesando…"
                : "Procesar"}
            </button>

            <button
              type="button"
              className="btn btn--secondary"
              onClick={downloadZip}
              disabled={status !== "done" || !sessionId}
            >
              Descargar ZIP
            </button>
          </div>

          {(status !== "idle" || error) && (
            <ProgressBar
              state={status}
              message={error ?? undefined}
              progress={progress}
            />
          )}

          {status === "done" && (
            <p className="result">
              {stickers.length} sticker{stickers.length === 1 ? "" : "s"}{" "}
              extraído{stickers.length === 1 ? "" : "s"}
              {elapsed != null ? ` en ${elapsed.toFixed(1)}s` : ""}.
            </p>
          )}
        </section>

        <section className="card">
          <header className="card__head">
            <h2>Vista previa</h2>
            {stickers.length > 0 && (
              <span className="badge">{stickers.length} PNGs</span>
            )}
          </header>
          <StickerGrid stickers={stickers} />
        </section>
      </main>

      <footer className="app__foot">
        Procesamiento local · OpenCV clásico · PNG sin recomprimir
      </footer>
    </div>
  );
}

function uploadWithProgress(
  url: string,
  files: File[],
  options: ExtractorOptions,
  onProgress: (fraction: number) => void
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.responseType = "json";

    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    });
    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response);
      else {
        const message =
          (xhr.response && (xhr.response as { error?: string }).error) ||
          `HTTP ${xhr.status}`;
        reject(new Error(message));
      }
    });
    xhr.addEventListener("error", () =>
      reject(new Error("Error de red al subir"))
    );

    const form = new FormData();
    for (const f of files) form.append("files", f, f.name);
    // Tunables as form fields; backend coerces them to numbers/booleans.
    form.append("bgThreshold", String(options.bgThreshold));
    form.append("minArea", String(options.minArea));
    form.append("padding", String(options.padding));
    form.append("morphOpen", String(options.morphOpen));
    form.append("morphClose", String(options.morphClose));
    form.append("fillHoles", options.fillHoles ? "true" : "false");
    form.append("useWatershed", options.useWatershed ? "true" : "false");
    form.append("watershedMinArea", String(options.watershedMinArea));
    form.append("watershedMinDistance", String(options.watershedMinDistance));
    xhr.send(form);
  });
}
