export const SELLER_PHOTO_CONTROLS = {
  size: { label: "Tamaño en TV", min: 75, max: 175, initial: 100 },
  zoom: { label: "Acercar foto", min: 100, max: 300, initial: 100 },
  x: { label: "Izquierda ↔ derecha", min: 0, max: 100, initial: 50 },
  y: { label: "Arriba ↔ abajo", min: 0, max: 100, initial: 50 },
} as const;

export type SellerPhotoDisplay = Record<keyof typeof SELLER_PHOTO_CONTROLS, number>;

export const DEFAULT_SELLER_PHOTO_DISPLAY: SellerPhotoDisplay = {
  size: SELLER_PHOTO_CONTROLS.size.initial,
  zoom: SELLER_PHOTO_CONTROLS.zoom.initial,
  x: SELLER_PHOTO_CONTROLS.x.initial,
  y: SELLER_PHOTO_CONTROLS.y.initial,
};
