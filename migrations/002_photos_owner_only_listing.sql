-- Списъкът със снимки е видим само за собственика им (преди: за всеки, без вход).
DROP POLICY IF EXISTS "mem_photos_read" ON storage.objects;
CREATE POLICY "mem_photos_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'memory-photos'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

DROP POLICY IF EXISTS "ppl_photos_read" ON storage.objects;
CREATE POLICY "ppl_photos_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'people-photos'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

