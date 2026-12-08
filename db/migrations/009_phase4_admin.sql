-- Additive administration grants; previous migrations remain immutable.
GRANT INSERT ON resources,clinic_contacts TO citas_app;
GRANT UPDATE ON clinic_contacts TO citas_app;
GRANT DELETE ON time_off TO citas_app;
ALTER TABLE users ADD COLUMN active boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN profile_version integer NOT NULL DEFAULT 1 CHECK(profile_version>0);
DO $$ DECLARE constraint_name text;
BEGIN
 SELECT conname INTO constraint_name FROM pg_constraint
 WHERE conrelid='appointments'::regclass AND contype='c'
 AND pg_get_constraintdef(oid) LIKE '%cardinality(booking_channels)%';
 IF constraint_name IS NOT NULL THEN EXECUTE format('ALTER TABLE appointments DROP CONSTRAINT %I',constraint_name); END IF;
END $$;
ALTER TABLE appointments ADD CONSTRAINT appointment_channels_or_exception CHECK(
 booking_channels<@ARRAY['email','whatsapp']::text[] AND
 (cardinality(booking_channels)>0 OR COALESCE(length(btrim(notification_exception_reason)) BETWEEN 1 AND 500,false))
);
CREATE TRIGGER settings_agenda_notify AFTER UPDATE ON app_settings FOR EACH STATEMENT EXECUTE FUNCTION agenda_invalidate();
CREATE TABLE agenda_stream_leases (
 id uuid PRIMARY KEY,actor_id integer NOT NULL REFERENCES users(id),expires_at timestamptz NOT NULL
);
CREATE INDEX agenda_stream_actor_idx ON agenda_stream_leases(actor_id,expires_at);
GRANT SELECT,INSERT,DELETE ON agenda_stream_leases TO citas_app;
CREATE TABLE admin_operation_keys (
 actor_id integer NOT NULL REFERENCES users(id),scope text NOT NULL,key text NOT NULL,
 request_hash text NOT NULL,response jsonb NOT NULL,expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '7 days',
 PRIMARY KEY(actor_id,scope,key)
);
GRANT SELECT,INSERT,UPDATE ON admin_operation_keys TO citas_app;
