import { spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { PythonJobResult, PythonManifest, ExtractorOptions, DEFAULT_OPTIONS } from "../types";

const PYTHON_BIN = process.env.PYTHON_BIN || "python3";
const SCRIPT_PATH =
  process.env.STICKER_SCRIPT_PATH ||
  path.resolve(__dirname, "..", "..", "python", "sticker_extractor.py");

export interface RunOptions {
  inputDir: string;
  outputDir: string;
  previewDir: string;
  manifestPath: string;
  options?: Partial<ExtractorOptions>;
  onProgress?: (msg: string) => void;
}

/**
 * Build the CLI argument vector from an options object. Unknown keys are
 * silently ignored, so the frontend can pass experimental fields without
 * breaking the backend.
 */
function buildArgs(opts: RunOptions): string[] {
  const cfg: ExtractorOptions = { ...DEFAULT_OPTIONS, ...(opts.options || {}) };
  const args: string[] = [
    SCRIPT_PATH,
    "--input", opts.inputDir,
    "--output", opts.outputDir,
    "--preview", opts.previewDir,
    "--manifest", opts.manifestPath,
    "--bg-threshold", String(cfg.bgThreshold),
    "--min-area", String(cfg.minArea),
    "--padding", String(cfg.padding),
    "--morph-open", String(cfg.morphOpen),
    "--morph-close", String(cfg.morphClose),
    "--watershed-min-area", String(cfg.watershedMinArea),
    "--watershed-min-distance", String(cfg.watershedMinDistance),
  ];
  if (cfg.fillHoles) args.push("--fill-holes");
  if (cfg.useWatershed) args.push("--use-watershed");
  return args;
}

export function runExtractor(opts: RunOptions): Promise<PythonJobResult> {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(SCRIPT_PATH)) {
      reject(
        Object.assign(new Error(`Python script not found: ${SCRIPT_PATH}`), {
          status: 500,
        })
      );
      return;
    }

    const args = buildArgs(opts);

    const child = spawn(PYTHON_BIN, args, {
      stdio: ["ignore", "pipe", "pipe"],
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutChunks.push(chunk);
      const text = chunk.toString("utf8");
      if (opts.onProgress) {
        for (const line of text.split(/\r?\n/)) {
          if (line.trim()) opts.onProgress(line.trim());
        }
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderrChunks.push(chunk);
      const text = chunk.toString("utf8");
      // eslint-disable-next-line no-console
      console.log(`[python] ${text.trimEnd()}`);
      if (opts.onProgress) {
        for (const line of text.split(/\r?\n/)) {
          if (line.trim()) opts.onProgress(line.trim());
        }
      }
    });

    child.on("error", (err) => {
      reject(
        Object.assign(
          new Error(
            `Failed to start Python (${PYTHON_BIN}): ${err.message}. ` +
              "Make sure Python 3 and the requirements are installed."
          ),
          { status: 500 }
        )
      );
    });

    child.on("close", (code) => {
      if (code !== 0) {
        const stderr = Buffer.concat(stderrChunks).toString("utf8");
        const stdout = Buffer.concat(stdoutChunks).toString("utf8");
        reject(
          Object.assign(
            new Error(
              `Python script exited with code ${code}.\n` +
                `stderr: ${stderr.slice(-2000)}\n` +
                `stdout: ${stdout.slice(-1000)}`
            ),
            { status: 500 }
          )
        );
        return;
      }

      if (!fs.existsSync(opts.manifestPath)) {
        reject(
          Object.assign(
            new Error("Python finished but no manifest was written"),
            { status: 500 }
          )
        );
        return;
      }

      try {
        const manifest: PythonManifest = JSON.parse(
          fs.readFileSync(opts.manifestPath, "utf8")
        );
        resolve({
          manifest,
          stdout: Buffer.concat(stdoutChunks).toString("utf8"),
          stderr: Buffer.concat(stderrChunks).toString("utf8"),
        });
      } catch (err) {
        reject(
          Object.assign(
            new Error(
              `Could not parse manifest: ${(err as Error).message}`
            ),
            { status: 500 }
          )
        );
      }
    });
  });
}
