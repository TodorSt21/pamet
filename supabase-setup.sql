-- ═══════════════════════════════════════════════════════════════
-- ПАМЕТ — Supabase Setup
-- Run this in: Supabase Dashboard → SQL Editor → New Query
--
-- NOTE: Supabase stops auto-granting Data API access to new public
-- tables on Oct 30, 2026. Every new table below gets its own explicit
-- GRANTs right after its CREATE TABLE — do the same for any table you
-- add later. RLS policies alone are not enough; without a GRANT the
-- Data API can't reach the table at all.
-- ═══════════════════════════════════════════════════════════════

-- 1. MEMORIES TABLE
CREATE TABLE IF NOT EXISTS public.memories (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id     UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  text        TEXT NOT NULL DEFAULT '',
  event_date  DATE,
  location    TEXT DEFAULT '',
  person      TEXT DEFAULT '',
  item        TEXT DEFAULT '',
  notes       TEXT DEFAULT '',
  pin         JSONB,
  tags        JSONB DEFAULT '{"general":[],"activity":[],"emotion":[]}'::jsonb,
  is_milestone BOOLEAN DEFAULT false,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- Safe to re-run: adds the column to a memories table that already
-- existed before is_milestone was introduced (CREATE TABLE IF NOT
-- EXISTS above is a no-op on an existing table).
ALTER TABLE public.memories ADD COLUMN IF NOT EXISTS is_milestone BOOLEAN DEFAULT false;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.memories TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.memories TO service_role;

-- 2. PEOPLE TABLE
CREATE TABLE IF NOT EXISTS public.people (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id     UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  name        TEXT NOT NULL,
  photo_url   TEXT,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.people TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.people TO service_role;

-- 3. MEMORY MEDIA TABLE
CREATE TABLE IF NOT EXISTS public.memory_media (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  memory_id     UUID REFERENCES public.memories(id) ON DELETE CASCADE NOT NULL,
  storage_path  TEXT NOT NULL,
  position      INTEGER DEFAULT 0
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.memory_media TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.memory_media TO service_role;

-- 4. ROW LEVEL SECURITY
ALTER TABLE public.memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.people ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_media ENABLE ROW LEVEL SECURITY;

-- Memories: users only access their own rows
DROP POLICY IF EXISTS "user_memories" ON public.memories;
CREATE POLICY "user_memories" ON public.memories
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- People: users only access their own rows
DROP POLICY IF EXISTS "user_people" ON public.people;
CREATE POLICY "user_people" ON public.people
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Memory media: accessible if the parent memory belongs to the user
DROP POLICY IF EXISTS "user_memory_media" ON public.memory_media;
CREATE POLICY "user_memory_media" ON public.memory_media
  FOR ALL
  USING  (EXISTS (SELECT 1 FROM public.memories WHERE id = memory_id AND user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.memories WHERE id = memory_id AND user_id = auth.uid()));


-- 5. DESKTOP WRITER (same as migrations/001_desktop_writer.sql)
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

-- 6. SOURCE + UPDATED_AT (same as migrations/003)
ALTER TABLE public.memories
  ADD COLUMN IF NOT EXISTS source TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE UNIQUE INDEX IF NOT EXISTS memories_user_source_key ON public.memories (user_id, source);

CREATE OR REPLACE FUNCTION public.touch_memory() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF (to_jsonb(NEW) - 'retro' - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'retro' - 'updated_at') THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS memories_touch ON public.memories;
CREATE TRIGGER memories_touch BEFORE UPDATE ON public.memories
  FOR EACH ROW EXECUTE FUNCTION public.touch_memory();

CREATE OR REPLACE FUNCTION public.touch_memory_from_media() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE public.memories SET updated_at = now() WHERE id = COALESCE(NEW.memory_id, OLD.memory_id);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS memory_media_touch ON public.memory_media;
CREATE TRIGGER memory_media_touch AFTER INSERT OR UPDATE OR DELETE ON public.memory_media
  FOR EACH ROW EXECUTE FUNCTION public.touch_memory_from_media();

-- ═══════════════════════════════════════════════════════════════
-- STORAGE — run AFTER creating the buckets in the dashboard
-- Dashboard → Storage → New Bucket:
--   • "memory-photos"  (Public: ON)
--   • "people-photos"  (Public: ON)
-- Then run the policies below:
-- ═══════════════════════════════════════════════════════════════

-- memory-photos: only the owner can upload/delete/list; files open by exact URL
DROP POLICY IF EXISTS "mem_photos_upload" ON storage.objects;
DROP POLICY IF EXISTS "mem_photos_delete" ON storage.objects;
DROP POLICY IF EXISTS "mem_photos_read" ON storage.objects;

CREATE POLICY "mem_photos_upload" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'memory-photos'
    AND (storage.foldername(name))[1] = auth.uid()::text);

CREATE POLICY "mem_photos_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'memory-photos'
    AND (storage.foldername(name))[1] = auth.uid()::text);

CREATE POLICY "mem_photos_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'memory-photos'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

-- people-photos: same pattern
DROP POLICY IF EXISTS "ppl_photos_upload" ON storage.objects;
DROP POLICY IF EXISTS "ppl_photos_delete" ON storage.objects;
DROP POLICY IF EXISTS "ppl_photos_read" ON storage.objects;

CREATE POLICY "ppl_photos_upload" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'people-photos'
    AND (storage.foldername(name))[1] = auth.uid()::text);

CREATE POLICY "ppl_photos_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'people-photos'
    AND (storage.foldername(name))[1] = auth.uid()::text);

CREATE POLICY "ppl_photos_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'people-photos'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);
