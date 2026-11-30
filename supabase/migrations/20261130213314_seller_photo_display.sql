ALTER TABLE public.sellers
  ADD COLUMN avatar_display jsonb,
  ADD CONSTRAINT sellers_avatar_display_valid CHECK (
    avatar_display IS NULL
    OR (
      jsonb_typeof(avatar_display) = 'object'
      AND jsonb_path_match(
        avatar_display,
        'strict $.size >= 75 && $.size <= 175
          && $.zoom >= 100 && $.zoom <= 300
          && $.x >= 0 && $.x <= 100
          && $.y >= 0 && $.y <= 100',
        '{}'::jsonb,
        true
      ) IS TRUE
    )
  );
