import { useCallback, useRef, useState } from "react";

interface Props {
  files: File[];
  onFilesAdded: (files: File[]) => void;
  onRemove: (index: number) => void;
  onClear: () => void;
  disabled?: boolean;
}

const ACCEPTED = [".png", ".jpg", ".jpeg", ".webp"];
const ACCEPT_ATTR = ACCEPTED.join(",");

export default function FileUploader({
  files,
  onFilesAdded,
  onRemove,
  onClear,
  disabled,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);

  const addFiles = useCallback(
    (incoming: FileList | File[]) => {
      const list = Array.from(incoming).filter((f) => {
        const name = f.name.toLowerCase();
        return ACCEPTED.some((ext) => name.endsWith(ext));
      });
      if (list.length) onFilesAdded(list);
    },
    [onFilesAdded]
  );

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") setDragActive(true);
    else if (e.type === "dragleave" || e.type === "drop") setDragActive(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (disabled) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length) {
      addFiles(e.dataTransfer.files);
    }
  };

  const formatBytes = (n: number) => {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="uploader">
      <div
        className={`dropzone ${dragActive ? "dropzone--active" : ""} ${
          disabled ? "dropzone--disabled" : ""
        }`}
        onDragEnter={handleDrag}
        onDragLeave={handleDrag}
        onDragOver={handleDrag}
        onDrop={handleDrop}
        onClick={() => !disabled && inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (!disabled && (e.key === "Enter" || e.key === " ")) {
            inputRef.current?.click();
          }
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT_ATTR}
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <div className="dropzone__icon" aria-hidden>
          <svg viewBox="0 0 24 24" width="40" height="40" fill="none"
            stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"
            strokeLinejoin="round">
            <path d="M12 3v12" />
            <path d="m7 8 5-5 5 5" />
            <path d="M5 21h14a2 2 0 0 0 2-2v-3H3v3a2 2 0 0 0 2 2Z" />
          </svg>
        </div>
        <div className="dropzone__title">
          {dragActive
            ? "Suelta las imágenes aquí"
            : "Arrastra tus láminas o haz clic para seleccionar"}
        </div>
        <div className="dropzone__hint">PNG, JPG, WEBP · hasta 20 archivos</div>
      </div>

      {files.length > 0 && (
        <div className="filelist">
          <div className="filelist__head">
            <span>{files.length} archivo{files.length === 1 ? "" : "s"}</span>
            <button
              type="button"
              className="link"
              onClick={onClear}
              disabled={disabled}
            >
              Quitar todos
            </button>
          </div>
          <ul>
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`}>
                <span className="filelist__name" title={f.name}>
                  {f.name}
                </span>
                <span className="filelist__size">{formatBytes(f.size)}</span>
                <button
                  type="button"
                  className="filelist__remove"
                  onClick={() => onRemove(i)}
                  disabled={disabled}
                  aria-label={`Quitar ${f.name}`}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
