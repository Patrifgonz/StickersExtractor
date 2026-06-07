import { ExtractorOptions } from "../types";

interface Props {
  options: ExtractorOptions;
  onChange: (next: ExtractorOptions) => void;
  disabled?: boolean;
}

interface FieldProps {
  label: string;
  hint?: string;
  children: React.ReactNode;
}

function Field({ label, hint, children }: FieldProps) {
  return (
    <label className="opt__field">
      <span className="opt__label">
        {label}
        {hint && <small className="opt__hint">{hint}</small>}
      </span>
      {children}
    </label>
  );
}

export default function OptionsPanel({ options, onChange, disabled }: Props) {
  const set = <K extends keyof ExtractorOptions>(
    key: K,
    value: ExtractorOptions[K]
  ) => {
    onChange({ ...options, [key]: value });
  };

  return (
    <details className="opt" open>
      <summary className="opt__summary">
        <span>Ajustes de detección</span>
        <small>
          Cambia los parámetros si algún sticker se recorta mal o se mezcla con
          el fondo.
        </small>
      </summary>
      <div className="opt__grid">
        <Field
          label="Umbral de fondo"
          hint={`0–255 (${options.bgThreshold})`}
        >
          <input
            type="range"
            min={200}
            max={254}
            value={options.bgThreshold}
            disabled={disabled}
            onChange={(e) => set("bgThreshold", parseInt(e.target.value, 10))}
          />
        </Field>
        <Field
          label="Área mínima (px²)"
          hint={`≥ ${options.minArea}`}
        >
          <input
            type="range"
            min={100}
            max={5000}
            step={50}
            value={options.minArea}
            disabled={disabled}
            onChange={(e) => set("minArea", parseInt(e.target.value, 10))}
          />
        </Field>
        <Field
          label="Margen de recorte (px)"
          hint={`${options.padding}px alrededor`}
        >
          <input
            type="range"
            min={0}
            max={80}
            value={options.padding}
            disabled={disabled}
            onChange={(e) => set("padding", parseInt(e.target.value, 10))}
          />
        </Field>
        <Field
          label="Kernel morfológico open"
          hint={`${options.morphOpen}px (limpia ruido)`}
        >
          <input
            type="range"
            min={0}
            max={15}
            value={options.morphOpen}
            disabled={disabled}
            onChange={(e) => set("morphOpen", parseInt(e.target.value, 10))}
          />
        </Field>
        <Field
          label="Kernel morfológico close"
          hint={`${options.morphClose}px (cierra huecos)`}
        >
          <input
            type="range"
            min={0}
            max={15}
            value={options.morphClose}
            disabled={disabled}
            onChange={(e) => set("morphClose", parseInt(e.target.value, 10))}
          />
        </Field>
        <Field
          label="Watershed"
          hint="Separa stickers pegados (experimental)"
        >
          <span className="opt__toggle">
            <input
              type="checkbox"
              checked={options.useWatershed}
              disabled={disabled}
              onChange={(e) => set("useWatershed", e.target.checked)}
            />
            <span>{options.useWatershed ? "Activado" : "Desactivado"}</span>
          </span>
        </Field>
        <Field
          label="Rellenar huecos"
          hint="Cierra ventanas internas del sticker"
        >
          <span className="opt__toggle">
            <input
              type="checkbox"
              checked={options.fillHoles}
              disabled={disabled}
              onChange={(e) => set("fillHoles", e.target.checked)}
            />
            <span>{options.fillHoles ? "Activado" : "Desactivado"}</span>
          </span>
        </Field>
      </div>
    </details>
  );
}
