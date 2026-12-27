-- source: откъде е внесен споменът (notion:<страница>#<номер>); updated_at: за седмичното копие в Notion.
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
