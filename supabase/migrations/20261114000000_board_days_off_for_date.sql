-- Public board day-off badges must reflect the date being viewed, including
-- historical weekly schedules and per-date overrides.
CREATE FUNCTION public.board_days_off_for_date(p_date date)
RETURNS TABLE(seller_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.id
  FROM public.sellers s
  LEFT JOIN LATERAL (
    SELECT h.weekday, h.effective_date
    FROM public.seller_weekly_days_off_history h
    WHERE h.seller_id = s.id AND h.effective_date <= p_date
    ORDER BY h.effective_date DESC
    LIMIT 1
  ) history ON true
  LEFT JOIN public.seller_weekly_days_off weekly ON weekly.seller_id = s.id
  LEFT JOIN public.seller_day_off_overrides override
    ON override.seller_id = s.id AND override.off_date = p_date
  WHERE s.is_active AND s.show_on_board AND NOT s.is_manager
    AND COALESCE(
      override.is_off,
      CASE
        WHEN history.effective_date IS NOT NULL
          THEN history.weekday = EXTRACT(ISODOW FROM p_date)::int
        WHEN p_date = (now() AT TIME ZONE 'America/Santo_Domingo')::date
          THEN weekly.weekday = EXTRACT(ISODOW FROM p_date)::int
        ELSE false
      END,
      false
    );
$$;
REVOKE ALL ON FUNCTION public.board_days_off_for_date(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.board_days_off_for_date(date) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';

