import { SplitterOptions } from "../types";

interface Props {
  options: SplitterOptions;
  onChange: (next: SplitterOptions) => void;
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
  const set = <K extends keyof SplitterOptions>(
    key: K,
    value: SplitterOptions[K]
  ) => {
    onChange({ ...options, [key]: value });
  };

  return (
    <details className="opt" open>
      <summary className="opt__summary">
        <span>Ajustes de detección</span>
        <small>
          Solo cambian cómo se localizan los stickers. Nunca se tocan los
          píxeles del interior del recorte.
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
            min={500}
            max={20000}
            step={100}
            value={options.minArea}
            disabled={disabled}
            onChange={(e) => set("minArea", parseInt(e.target.value, 10))}
          />
        </Field>
        <Field
          label="Margen de recorte (px)"
          hint={`${options.padding}px alrededor del bbox`}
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
          label="Recortar bbox hacia adentro (px)"
          hint={`−${options.padNegative}px — útil si se come al vecino`}
        >
          <input
            type="range"
            min={0}
            max={60}
            value={options.padNegative}
            disabled={disabled}
            onChange={(e) => set("padNegative", parseInt(e.target.value, 10))}
          />
        </Field>
        <Field
          label="Fusión de píxeles (dilate)"
          hint={`${options.mergeDilate}px — une puntos sueltos`}
        >
          <input
            type="range"
            min={0}
            max={15}
            value={options.mergeDilate}
            disabled={disabled}
            onChange={(e) => set("mergeDilate", parseInt(e.target.value, 10))}
          />
        </Field>
        <Field
          label="Cierre morfológico"
          hint={`${options.morphCloseSize}px — 0 = desactivado`}
        >
          <input
            type="range"
            min={0}
            max={15}
            value={options.morphCloseSize}
            disabled={disabled}
            onChange={(e) => set("morphCloseSize", parseInt(e.target.value, 10))}
          />
        </Field>
        <Field
          label="Tamaño máx. para detectar"
          hint={`${options.detectionMaxSide}px — se reduce solo para localizar`}
        >
          <input
            type="range"
            min={600}
            max={3000}
            step={100}
            value={options.detectionMaxSide}
            disabled={disabled}
            onChange={(e) => set("detectionMaxSide", parseInt(e.target.value, 10))}
          />
        </Field>
        <Field
          label="Recortar al contorno"
          hint="Transparenta el fondo del bbox (no recomendado)"
        >
          <span className="opt__toggle">
            <input
              type="checkbox"
              checked={options.trimToBlob}
              disabled={disabled}
              onChange={(e) => set("trimToBlob", e.target.checked)}
            />
            <span>{options.trimToBlob ? "Activado" : "Desactivado"}</span>
          </span>
        </Field>
      </div>
    </details>
  );
}
