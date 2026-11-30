"use client";

import React, { useCallback, useState } from "react";
import { DEFAULT_SELLER_PHOTO_DISPLAY, type SellerPhotoDisplay } from "@/lib/seller-photo-display";
import { cn } from "@/lib/utils";

interface AvatarBadgeProps {
  src: string | null | undefined;
  name: string;
  accentColor?: string;
  size?: "sm" | "md" | "lg" | "xl" | "tv";
  isFirstPlace?: boolean;
  className?: string;
  photoDisplay?: SellerPhotoDisplay | null;
}

const SIZE_CLASSES: Record<NonNullable<AvatarBadgeProps["size"]>, string> = {
  sm: "h-9 w-9 text-xs",
  md: "h-12 w-12 text-sm",
  lg: "h-16 w-16 text-lg",
  xl: "h-20 w-20 text-xl",
  tv: "h-16 w-16 sm:h-20 sm:w-20 2xl:h-24 2xl:w-24 text-lg sm:text-xl",
};

// Existing YacellTech uploads are 648×1011 promotional cards. Their portrait
// occupies this square, above the printed name. Frame it without rewriting the
// original upload; ordinary photos continue using the normal centered crop.
function portraitOffset(position: number, defaultOffset: number, imageSize: number, zoom: number) {
  const center = defaultOffset * zoom + (1 - zoom) / 2;
  // 50 keeps the original portrait centered; the endpoints reach the image edges.
  const edge = position <= 50 ? 0 : 1 - imageSize * zoom;
  return `${(center + (edge - center) * Math.abs(position - 50) / 50) * 100}%`;
}

function getPhotoStyle(framePortrait: boolean, { zoom, x, y }: SellerPhotoDisplay): React.CSSProperties {
  if (framePortrait) {
    const scale = zoom / 100;
    const width = 648 / 340;
    const height = 1011 / 340;
    return {
      position: "absolute",
      left: portraitOffset(x, -154 / 340, width, scale),
      top: portraitOffset(y, -180 / 340, height, scale),
      width: `${width * scale * 100}%`,
      height: `${height * scale * 100}%`,
      maxWidth: "none",
    };
  }

  const objectPosition = `${x}% ${y}%`;
  if (zoom === 100) return { objectPosition };

  // Size the image before it is drawn so the browser samples the original at the zoomed size.
  const extraSize = zoom - 100;
  return {
    position: "absolute",
    left: `${-(extraSize * x) / 100}%`,
    top: `${-(extraSize * y) / 100}%`,
    width: `${zoom}%`,
    height: `${zoom}%`,
    maxWidth: "none",
    objectPosition,
  };
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return "YT";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
}

export function AvatarBadge({
  src,
  name,
  accentColor = "#007AFF",
  size = "md",
  isFirstPlace = false,
  className,
  photoDisplay,
}: AvatarBadgeProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [portraitCardSrc, setPortraitCardSrc] = useState<string | null>(null);
  const showImage = Boolean(src && src !== failedSrc);
  const framePortrait = Boolean(src && src === portraitCardSrc);
  const updateFraming = useCallback((image: HTMLImageElement | null) => {
    if (!image?.complete || image.naturalWidth === 0) return;
    const { naturalWidth, naturalHeight } = image;
    // Exact proportions also support larger exports of this template.
    const isPortraitCard = naturalWidth * 1011 === naturalHeight * 648;
    setPortraitCardSrc(isPortraitCard ? src ?? null : null);
  }, [src]);

  return (
    <div
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center rounded-full overflow-hidden select-none bg-muted",
        SIZE_CLASSES[size],
        isFirstPlace
          ? "ring-1 ring-separator"
          : "",
        className
      )}
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={updateFraming}
          src={src!}
          alt={name}
          decoding="async"
          onLoad={(event) => updateFraming(event.currentTarget)}
          onError={() => setFailedSrc(src ?? null)}
          data-framing={framePortrait ? "portrait-card" : "photo"}
          style={getPhotoStyle(framePortrait, photoDisplay ?? DEFAULT_SELLER_PHOTO_DISPLAY)}
          className="h-full w-full object-cover bg-muted"
        />
      ) : (
        <div
          className="flex h-full w-full items-center justify-center font-medium text-foreground"
          style={{
            backgroundColor: `${accentColor}16`,
          }}
        >
          {getInitials(name)}
        </div>
      )}
    </div>
  );
}
