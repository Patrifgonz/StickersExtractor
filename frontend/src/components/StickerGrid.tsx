import { Sticker } from "../types";

interface Props {
  stickers: Sticker[];
}

export default function StickerGrid({ stickers }: Props) {
  if (stickers.length === 0) {
    return (
      <div className="empty">
        <p>Aún no se han extraído stickers.</p>
      </div>
    );
  }
  return (
    <div className="grid">
      {stickers.map((s) => (
        <a
          key={s.id}
          className="sticker"
          href={s.downloadUrl}
          download={s.filename}
          title={`${s.filename} · ${s.width}×${s.height}`}
        >
          <div className="sticker__thumb">
            <img
              src={s.previewUrl}
              alt={s.filename}
              loading="lazy"
              draggable={false}
            />
          </div>
          <div className="sticker__meta">
            <div className="sticker__name">{s.filename}</div>
            <div className="sticker__sub">
              {s.width}×{s.height} · {s.source}
            </div>
          </div>
        </a>
      ))}
    </div>
  );
}
