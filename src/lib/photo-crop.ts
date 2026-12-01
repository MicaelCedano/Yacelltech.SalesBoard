export const CROP_OUTPUT_SIZE = 512;
export const CROP_MAX_ZOOM = 6;

export interface CropState {
  /** 1 = la foto apenas cubre el círculo. */
  zoom: number;
  /** Centro del recorte en la foto, de 0 a 1. */
  cx: number;
  cy: number;
}

/** Lado del cuadrado (en píxeles de la foto original) que se ve en el círculo. */
export function cropSide(width: number, height: number, zoom: number) {
  return Math.min(width, height) / zoom;
}

/** Mantiene el recorte dentro de la foto. */
export function clampCrop(width: number, height: number, { zoom, cx, cy }: CropState): CropState {
  const z = Math.min(CROP_MAX_ZOOM, Math.max(1, zoom));
  const side = cropSide(width, height, z);
  const halfX = side / 2 / width;
  const halfY = side / 2 / height;
  return {
    zoom: z,
    cx: Math.min(1 - halfX, Math.max(halfX, cx)),
    cy: Math.min(1 - halfY, Math.max(halfY, cy)),
  };
}

/**
 * Encuadre inicial: horizontal al centro; en fotos verticales (retratos de
 * medio cuerpo) sube el recorte para que la cara quede arriba y grande.
 */
export function initialCrop(width: number, height: number): CropState {
  // Tarjetas promocionales de YacellTech (648×1011): el retrato ocupa un cuadro
  // conocido sobre el nombre impreso. Se enmarca cerrado en cabeza y hombros.
  if (width * 1011 === height * 648) {
    const unit = width / 648;
    const side = 250 * unit;
    return clampCrop(width, height, {
      zoom: Math.min(width, height) / side,
      cx: (324 * unit) / width,
      cy: (300 * unit) / height,
    });
  }
  const portrait = height > width;
  const zoom = portrait ? Math.min(CROP_MAX_ZOOM, Math.max(1, Math.min(2.5, height / width / 0.9))) : 1;
  const side = cropSide(width, height, zoom);
  return clampCrop(width, height, { zoom, cx: 0.5, cy: portrait ? (side * 0.55) / height : 0.5 });
}

export function cropRect(width: number, height: number, crop: CropState) {
  const { zoom, cx, cy } = clampCrop(width, height, crop);
  const side = cropSide(width, height, zoom);
  return { sx: cx * width - side / 2, sy: cy * height - side / 2, side };
}
