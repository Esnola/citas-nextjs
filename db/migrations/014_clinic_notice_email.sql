-- Fase 5c. New immutable migration; no transport flags, sends or copied contacts.
-- clinic_phone already exists and is editable; add only the missing center email.
ALTER TABLE app_settings ADD COLUMN clinic_email text;
ALTER TABLE app_settings ADD CONSTRAINT app_settings_clinic_email_check
 CHECK(clinic_email IS NULL OR (
  length(clinic_email) BETWEEN 3 AND 254
  AND clinic_email=lower(btrim(clinic_email))
  AND clinic_email !~ '[[:space:]]'
  AND clinic_email ~ '^[^@]+@[^@]+[.][^@]+$'
 ));
