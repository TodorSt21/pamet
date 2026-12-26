-- Десктоп „Писалня“ (desk/). Само добавя; телефонният ап работи и без промени.
ALTER TABLE public.memories
  ADD COLUMN IF NOT EXISTS date_precision TEXT NOT NULL DEFAULT 'day'
    CHECK (date_precision IN ('day','month','season','year','decade')),
  ADD COLUMN IF NOT EXISTS context JSONB NOT NULL DEFAULT '{}'::jsonb, -- music, fashion, prices, tech, gone
  ADD COLUMN IF NOT EXISTS retro   JSONB NOT NULL DEFAULT '{}'::jsonb; -- status, hook

-- Места, внесени от Google My Maps
CREATE TABLE IF NOT EXISTS public.places (
  id           UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id      UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL DEFAULT auth.uid(),
  map_name     TEXT NOT NULL DEFAULT '',
  layer        TEXT NOT NULL DEFAULT '',
  name         TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  lat          DOUBLE PRECISION NOT NULL,
  lng          DOUBLE PRECISION NOT NULL,
  external_key TEXT NOT NULL,
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (user_id, map_name, external_key)
);

ALTER TABLE public.places ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "user_places" ON public.places;
CREATE POLICY "user_places" ON public.places
  FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.places TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
