import { Request, Response, NextFunction } from "express";

export interface ApiError extends Error {
  status?: number;
  code?: string;
}

export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).json({ error: "Not found" });
}

export function errorHandler(
  err: ApiError,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  const status = err.status ?? 500;
  if (status >= 500) {
    // eslint-disable-next-line no-console
    console.error("[error]", err);
  }
  res.status(status).json({
    error: err.message || "Internal server error",
    code: err.code,
  });
}
