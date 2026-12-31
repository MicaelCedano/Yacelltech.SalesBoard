-- "Otros vendedores": mensuales y pasantes. No salen en la TV ni suman al Manager; solo aparecen en el reporte.
ALTER TABLE public.sellers
  ADD COLUMN IF NOT EXISTS seller_kind TEXT NOT NULL DEFAULT 'regular';

ALTER TABLE public.sellers
  DROP CONSTRAINT IF EXISTS sellers_seller_kind_check;
ALTER TABLE public.sellers
  ADD CONSTRAINT sellers_seller_kind_check CHECK (seller_kind IN ('regular', 'monthly', 'intern'));
