"use client";

import { useEffect, useId, useState, type CSSProperties } from "react";
import { Camera, Trash2 } from "lucide-react";
import { AvatarBadge } from "@/components/ui/avatar-badge";
import { PhotoCropper } from "@/components/admin/photo-cropper";
import { CROP_OUTPUT_SIZE } from "@/lib/photo-crop";
import {
  DEFAULT_SELLER_PHOTO_DISPLAY,
  SELLER_PHOTO_CONTROLS,
  type SellerPhotoDisplay,
} from "@/lib/seller-photo-display";

interface SellerPhotoFieldProps {
  label?: string;
  url: string;
  /** Foto ya guardada del vendedor; si difiere de `url`, se avisa que falta guardar. */
  savedUrl?: string;
  name: string;
  color: string;
  uploading: boolean;
  onChange: (url: string) => void;
  onUpload: (file: File) => Promise<boolean | void>;
  display?: {
    value: SellerPhotoDisplay | null;
    onChange: (display: SellerPhotoDisplay | null) => void;
  };
}

export function SellerPhotoField({ label = "Fotografía del vendedor", url, savedUrl, name, color, uploading, onChange, onUpload, display }: SellerPhotoFieldProps) {
  const id = useId();
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const showEditor = Boolean(url && display);
  const photo = display?.value ?? DEFAULT_SELLER_PHOTO_DISPLAY;
  // Las fotos recortadas aquí salen exactamente de 512×512: el recorte ya es el encuadre.
  const [croppedUrl, setCroppedUrl] = useState<string | null>(null);
  const isCropped = Boolean(url && croppedUrl === url);
  useEffect(() => {
    if (!url) return;
    let active = true;
    const probe = new Image();
    probe.onload = () => {
      if (active && probe.naturalWidth === CROP_OUTPUT_SIZE && probe.naturalHeight === CROP_OUTPUT_SIZE) setCroppedUrl(url);
    };
    probe.src = url;
    return () => { active = false; };
  }, [url]);
  const displayValue = display?.value;
  const onDisplayChange = display?.onChange;
  useEffect(() => {
    // Un recorte reemplaza los ajustes viejos de zoom y posición.
    if (!isCropped || !displayValue || !onDisplayChange) return;
    const { zoom, x, y } = DEFAULT_SELLER_PHOTO_DISPLAY;
    if (displayValue.zoom !== zoom || displayValue.x !== x || displayValue.y !== y) {
      onDisplayChange({ ...displayValue, zoom, x, y });
    }
  }, [isCropped, displayValue, onDisplayChange]);

  return (
    <div className="rounded-xl border border-separator bg-muted p-4">
      <p className="mb-3 text-sm font-medium text-foreground">{label}</p>
      {savedUrl !== undefined && url !== savedUrl && (
        <p role="status" className="mb-3 rounded-lg bg-amber-100 px-3 py-2 text-xs font-semibold text-amber-900">
          Foto sin guardar: pulsa «Guardar cambios» al final del formulario para publicarla en el tablero.
        </p>
      )}
      {showEditor && display && (
        <div className="mb-4 flex flex-wrap items-start justify-center gap-x-4 gap-y-3 border-b border-separator pb-4">
          <figure className="w-36 shrink-0 text-center" aria-label="Vista previa en TV">
            <figcaption className="mb-2 text-xs font-semibold text-secondary">Vista previa en TV</figcaption>
            <div className="flex h-36 items-center justify-center">
              <div className="seller-avatar-wrap" style={{ "--seller-avatar-scale": photo.size / 100 } as CSSProperties}>
                <AvatarBadge src={url} name={name || "Vendedor"} size="tv" className="seller-avatar" photoDisplay={photo} />
              </div>
            </div>
          </figure>
          <div className="min-w-[min(100%,10rem)] flex-1 space-y-2">
            {(Object.keys(SELLER_PHOTO_CONTROLS) as (keyof SellerPhotoDisplay)[]).filter((key) => !isCropped || key === "size").map((key) => {
              const { label, min, max } = SELLER_PHOTO_CONTROLS[key];
              const controlId = `${id}-${key}`;
              return (
                <div key={key}>
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <label htmlFor={controlId} className="font-semibold text-foreground">{label}</label>
                    <span className="tabular-nums text-secondary" aria-hidden="true">{photo[key]}%</span>
                  </div>
                  <input
                    id={controlId}
                    type="range"
                    min={min}
                    max={max}
                    value={photo[key]}
                    aria-valuetext={`${photo[key]}%`}
                    className="block h-5 w-full cursor-pointer accent-accent focus-visible:outline-accent"
                    onChange={(event) => display.onChange({ ...photo, [key]: event.currentTarget.valueAsNumber })}
                  />
                </div>
              );
            })}
            {isCropped && (
              <p className="text-xs leading-relaxed text-secondary">
                El encuadre es el del recorte. Para cambiarlo, sube la foto de nuevo y recórtala.
              </p>
            )}
            <button
              type="button"
              disabled={!display.value}
              onClick={() => display.onChange(null)}
              className="rounded text-xs font-semibold text-accent hover:underline focus-visible:outline-accent disabled:opacity-50 disabled:no-underline"
            >
              Restablecer foto
            </button>
          </div>
        </div>
      )}
      {pendingFile && (
        <PhotoCropper
          file={pendingFile}
          busy={uploading}
          onCancel={() => setPendingFile(null)}
          onConfirm={async (cropped) => {
            const ok = await onUpload(cropped);
            if (ok !== false) setPendingFile(null);
          }}
        />
      )}
      <div className="flex flex-wrap items-center gap-4">
        {!showEditor && <AvatarBadge src={url || null} name={name || "Vendedor"} accentColor={color} size="xl" />}
        <div className="min-w-0 flex-1 space-y-2">
          <label htmlFor={id} className="flex items-center gap-2 text-sm font-semibold text-secondary">
            <Camera className="h-4 w-4" aria-hidden="true" />
            {uploading ? "Subiendo fotografía…" : url ? "Cambiar fotografía" : "Subir fotografía"}
          </label>
          <input
            id={id}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif"
            disabled={uploading}
            aria-describedby={`${id}-help`}
            className="block w-full min-w-0 text-xs text-secondary file:mr-2 file:cursor-pointer file:rounded-lg file:border-0 file:bg-accent-soft file:px-3 file:py-2 file:font-semibold file:text-secondary hover:file:bg-accent-soft focus-visible:outline-accent disabled:opacity-50"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) setPendingFile(file);
            }}
          />
          {url && (
            <button type="button" disabled={uploading} onClick={() => onChange("")} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-danger-text hover:bg-danger-soft focus-visible:outline-accent disabled:opacity-50">
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Quitar fotografía
            </button>
          )}
        </div>
      </div>
      <p id={`${id}-help`} className="mt-3 text-xs leading-relaxed text-secondary">
        JPG, PNG, WebP o AVIF · Máximo 5 MB. Podrás recortarla antes de subirla. Guarda los cambios para publicar la foto. Sin foto se mostrarán las iniciales. Para un resultado más limpio, usa un retrato sin texto ni logos.
      </p>
      <details className="mt-3 text-xs text-secondary">
        <summary className="cursor-pointer rounded focus-visible:outline-accent">Usar un enlace de fotografía</summary>
        <label htmlFor={`${id}-url`} className="mt-2 block">Enlace de la imagen</label>
        <input id={`${id}-url`} type="url" value={url.startsWith("data:") ? "" : url} onChange={(event) => onChange(event.target.value)} disabled={uploading} placeholder="https://…" className="mt-1 w-full rounded-lg border border-separator bg-muted p-2 text-sm text-foreground focus-visible:outline-accent" />
      </details>
    </div>
  );
}
