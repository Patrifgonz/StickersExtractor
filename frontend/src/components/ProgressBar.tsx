interface Props {
  state: "idle" | "uploading" | "processing" | "done" | "error";
  message?: string;
  progress?: number; // 0..1, optional
}

export default function ProgressBar({ state, message, progress }: Props) {
  const labels: Record<Props["state"], string> = {
    idle: "Listo",
    uploading: "Subiendo imágenes…",
    processing: "Procesando con Python…",
    done: "¡Listo!",
    error: "Error",
  };

  const indeterminate =
    state !== "idle" && state !== "done" && state !== "error" && progress == null;

  const value = progress != null ? Math.max(0, Math.min(1, progress)) * 100 : 0;

  return (
    <div className={`progress progress--${state}`}>
      <div className="progress__label">
        <span>{message ?? labels[state]}</span>
        {progress != null && (
          <span className="progress__pct">{Math.round(value)}%</span>
        )}
      </div>
      <div className="progress__track">
        <div
          className={`progress__bar ${
            indeterminate ? "progress__bar--indeterminate" : ""
          }`}
          style={
            indeterminate
              ? undefined
              : { width: `${value}%` }
          }
        />
      </div>
    </div>
  );
}
