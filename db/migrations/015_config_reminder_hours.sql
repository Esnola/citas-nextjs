-- Fase 5d: permit 1h as an additional reminder without removing mandatory 2h.
-- Do not rewrite offsets, timezone, pending notifications or retired contacts.
DO $$
DECLARE constraint_name text;
BEGIN
 SELECT conname INTO constraint_name FROM pg_constraint
  WHERE conrelid='app_settings'::regclass AND contype='c'
   AND pg_get_constraintdef(oid) LIKE '%120 <= ALL (reminder_offsets_minutes)%';
 IF constraint_name IS NULL THEN
  RAISE EXCEPTION 'Expected original reminder range constraint was not found';
 END IF;
 EXECUTE format('ALTER TABLE app_settings DROP CONSTRAINT %I',constraint_name);
END $$;
ALTER TABLE app_settings ADD CONSTRAINT app_settings_reminder_range_5d
 CHECK(60<=ALL(reminder_offsets_minutes) AND 20160>=ALL(reminder_offsets_minutes));
-- 120=ANY(...), sorted/unique, no-NULL checks and timezone validation stay intact.
