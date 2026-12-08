-- Clinical scheduling mutations added later must acquire pg_advisory_xact_lock(731042,1).
CREATE TABLE app_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK(id=1),
  clinic_name TEXT NOT NULL DEFAULT '' CHECK(length(clinic_name)<=100),
  clinic_address TEXT NOT NULL DEFAULT '',
  clinic_phone TEXT,
  timezone TEXT NOT NULL DEFAULT 'Europe/Madrid',
  appointment_duration_minutes INTEGER NOT NULL DEFAULT 30 CHECK(appointment_duration_minutes BETWEEN 5 AND 480),
  min_notice_minutes INTEGER NOT NULL DEFAULT 120 CHECK(min_notice_minutes>=0),
  max_horizon_days INTEGER NOT NULL DEFAULT 60 CHECK(max_horizon_days BETWEEN 1 AND 365),
  cancellation_window_hours INTEGER NOT NULL DEFAULT 24 CHECK(cancellation_window_hours BETWEEN 0 AND 720),
  reminder_offsets_minutes INTEGER[] NOT NULL DEFAULT '{120,1440,10080}',
  email_enabled BOOLEAN NOT NULL DEFAULT false,
  whatsapp_enabled BOOLEAN NOT NULL DEFAULT false,
  email_from_name TEXT, email_reply_to TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK(120=ANY(reminder_offsets_minutes)),
  CHECK(array_position(reminder_offsets_minutes,NULL) IS NULL),
  CHECK(120<=ALL(reminder_offsets_minutes) AND 20160>=ALL(reminder_offsets_minutes))
);
CREATE FUNCTION valid_reminder_offsets() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reminder_offsets_minutes IS DISTINCT FROM
    ARRAY(SELECT DISTINCT x FROM unnest(NEW.reminder_offsets_minutes) x ORDER BY x)
  THEN RAISE EXCEPTION 'Reminder offsets must be sorted and unique' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=NEW.timezone)
  THEN RAISE EXCEPTION 'Invalid clinic timezone' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER settings_validation BEFORE INSERT OR UPDATE ON app_settings FOR EACH ROW EXECUTE FUNCTION valid_reminder_offsets();
CREATE TABLE resources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 100),
  active BOOLEAN NOT NULL DEFAULT false,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE availability_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), resource_id UUID NOT NULL REFERENCES resources(id),
  weekday SMALLINT NOT NULL CHECK(weekday BETWEEN 0 AND 6),
  start_time TIME NOT NULL, end_time TIME NOT NULL, active BOOLEAN NOT NULL DEFAULT true,
  CHECK(start_time<end_time),
  CHECK(EXTRACT(SECOND FROM start_time)=0 AND EXTRACT(SECOND FROM end_time)=0),
  UNIQUE(resource_id,weekday,start_time,end_time),
  EXCLUDE USING gist (resource_id WITH =, weekday WITH =,
    (int4range(EXTRACT(HOUR FROM start_time)::int*60+EXTRACT(MINUTE FROM start_time)::int,
      EXTRACT(HOUR FROM end_time)::int*60+EXTRACT(MINUTE FROM end_time)::int,'[)')) WITH &&) WHERE(active)
);
CREATE TABLE clinic_contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 100),
  channel TEXT NOT NULL CHECK(channel IN ('email','whatsapp')),
  normalized_value TEXT,
  active BOOLEAN NOT NULL DEFAULT false,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(channel,normalized_value),
  CHECK(NOT active OR normalized_value IS NOT NULL),
  CHECK(normalized_value IS NULL OR
    (channel='whatsapp' AND normalized_value ~ '^\+[1-9][0-9]{7,14}$') OR
    (channel='email' AND normalized_value=lower(btrim(normalized_value)) AND normalized_value ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'))
);
-- Null inactive values are intentional non-sendable contact templates, not fake recipients.
