"use client";

import { useEffect, useRef, useState } from "react";
import {
  CROP_MAX_ZOOM,
  CROP_OUTPUT_SIZE,
  clampCrop,
  cropRect,
  cropSide,
  initialCrop,
  type CropState,
} from "@/lib/photo-crop";

const VIEW = 256;

interface PhotoCropperProps {
  file: File;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (cropped: File) => void;
}

export function PhotoCropper({ file, busy = false, onCancel, onConfirm }: PhotoCropperProps) {
  const [url, setUrl] = useState<string | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const drag = useRef<{ x: number; y: number; crop: CropState } | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [crop, setCrop] = useState<CropState | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  const onLoad = (image: HTMLImageElement) => {
    const w = image.naturalWidth;
    const h = image.naturalHeight;
    setSize({ w, h });
    setCrop(initialCrop(w, h));
  };

  // Posición de la foto dentro del círculo de vista previa.
  const imageStyle = (() => {
    if (!size || !crop) return { visibility: "hidden" as const };
    const { sx, sy, side } = cropRect(size.w, size.h, crop);
    const scale = VIEW / side;
    return {
      position: "absolute" as const,
      maxWidth: "none",
      width: size.w * scale,
      height: size.h * scale,
      left: -sx * scale,
      top: -sy * scale,
    };
  })();

  const confirm = () => {
    const image = imageRef.current;
    if (!image || !size || !crop) return;
    const { sx, sy, side } = cropRect(size.w, size.h, crop);
    const canvas = document.createElement("canvas");
    canvas.width = CROP_OUTPUT_SIZE;
    canvas.height = CROP_OUTPUT_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setError("No se pudo procesar la foto en este navegador.");
      return;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, sx, sy, side, side, 0, 0, CROP_OUTPUT_SIZE, CROP_OUTPUT_SIZE);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setError("No se pudo procesar la foto.");
          return;
        }
        const type = blob.type === "image/webp" ? "image/webp" : "image/jpeg";
        const name = `foto.${type === "image/webp" ? "webp" : "jpg"}`;
        onConfirm(new File([blob], name, { type }));
      },
      "image/webp",
      0.92,
    );
  };

  return (
    <div className="mb-4 rounded-xl border border-separator bg-background p-4" role="group" aria-label="Recortar fotografía">
      <p className="mb-1 text-sm font-semibold text-foreground">Recorta la foto</p>
      <p className="mb-3 text-xs text-secondary">Arrastra para mover y usa el control para acercar. Acerca hasta que la cara llene bien el círculo; lo que ves aquí es exactamente lo que se guarda.</p>
      <div className="flex flex-col items-center gap-3">
        <div
          className="relative cursor-grab touch-none select-none overflow-hidden rounded-full bg-muted active:cursor-grabbing"
          style={{ width: VIEW, height: VIEW }}
          onPointerDown={(event) => {
            if (!crop) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { x: event.clientX, y: event.clientY, crop };
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (!start || !size) return;
            const side = cropSide(size.w, size.h, start.crop.zoom);
            const perPixel = side / VIEW;
            setCrop(clampCrop(size.w, size.h, {
              zoom: start.crop.zoom,
              cx: start.crop.cx - ((event.clientX - start.x) * perPixel) / size.w,
              cy: start.crop.cy - ((event.clientY - start.y) * perPixel) / size.h,
            }));
          }}
          onPointerUp={() => { drag.current = null; }}
          onPointerCancel={() => { drag.current = null; }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            ref={(node) => {
              imageRef.current = node;
              if (node?.complete && node.naturalWidth && !size) onLoad(node);
            }}
            src={url ?? undefined}
            alt="Foto a recortar"
            draggable={false}
            onLoad={(event) => onLoad(event.currentTarget)}
            onError={() => setError("No se pudo leer la imagen. Prueba con otra foto.")}
            style={imageStyle}
          />
        </div>
        <label className="flex w-full max-w-xs items-center gap-2 text-xs font-semibold text-foreground">
          Acercar
          <input
            type="range"
            min={100}
            max={CROP_MAX_ZOOM * 100}
            value={Math.round((crop?.zoom ?? 1) * 100)}
            disabled={!crop}
            className="h-5 flex-1 cursor-pointer accent-accent"
            onChange={(event) => {
              if (!size || !crop) return;
              setCrop(clampCrop(size.w, size.h, { ...crop, zoom: event.currentTarget.valueAsNumber / 100 }));
            }}
          />
        </label>
        {error && <p role="alert" className="text-xs text-danger-text">{error}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onCancel} disabled={busy} className="rounded-lg px-3 py-2 text-xs font-semibold text-secondary hover:bg-accent-soft disabled:opacity-50">
            Cancelar
          </button>
          <button type="button" onClick={confirm} disabled={busy || !crop} className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
            Usar esta foto
          </button>
        </div>
      </div>
    </div>
  );
}
