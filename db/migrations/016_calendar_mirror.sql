-- Fase 6. Additive, immutable; no network, credentials, activation or backfill.
ALTER TABLE app_settings
 ADD COLUMN calendar_mirror_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN google_calendar_id text NOT NULL DEFAULT ''
 CHECK(length(google_calendar_id)<=254 AND google_calendar_id !~ '[[:space:][:cntrl:]]'),
 ADD CONSTRAINT calendar_mirror_configuration CHECK(NOT calendar_mirror_enabled OR google_calendar_id<>'');
ALTER TABLE notifications DROP CONSTRAINT notifications_channel_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_channel_check CHECK(channel IN ('email','whatsapp','calendar'));
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK(kind IN
 ('confirmation','reminder','cancellation','reschedule','clinic_notice','daily_digest','system_alert','conversation_reply','calendar_mirror'));
ALTER TABLE notifications ADD CONSTRAINT calendar_notification_contract CHECK
 ((channel='calendar')=(kind='calendar_mirror') AND
 (channel<>'calendar' OR (appointment_id IS NOT NULL AND patient_id IS NULL AND clinic_contact_id IS NULL
 AND conversation_id IS NULL AND rendered_content IS NULL)));

CREATE TABLE appointment_calendar_events (
 appointment_id uuid NOT NULL REFERENCES appointments(id),
 calendar_id text NOT NULL,
 google_event_id text NOT NULL CHECK(google_event_id ~ '^a[0-9a-f]{32}$'),
 last_version integer NOT NULL CHECK(last_version>0),
 deleted_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(appointment_id,calendar_id), UNIQUE(calendar_id,google_event_id)
);
GRANT SELECT,INSERT,UPDATE ON appointment_calendar_events TO citas_app;
CREATE INDEX calendar_notification_order_idx ON notifications(appointment_id,status)
 WHERE channel='calendar';

-- Runs in the appointment's transaction. Only patient name leaves the app.
-- A configured but paused mirror still records changes; resume catches cancellations.
CREATE FUNCTION enqueue_calendar_mirror(appointment uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE a appointments%ROWTYPE; calendar text;
BEGIN
 SELECT google_calendar_id INTO calendar FROM app_settings WHERE id=1;
 IF calendar IS NULL OR calendar='' THEN RETURN; END IF;
 SELECT * INTO a FROM appointments WHERE id=appointment;
 IF NOT FOUND THEN RETURN; END IF;
 UPDATE notifications SET status='skipped',terminal_at=clock_timestamp(),
  terminal_reason='calendar_superseded',updated_at=clock_timestamp()
 WHERE channel='calendar' AND appointment_id=a.id AND status IN ('pending','failed')
  AND terminal_at IS NULL AND (payload->>'version')::integer<a.version;
 INSERT INTO notifications(appointment_id,kind,channel,recipient,template,payload,scheduled_for,dedupe_key)
 VALUES(a.id,'calendar_mirror','calendar',calendar,'calendar-v1',
  jsonb_build_object('appointmentId',a.id,'version',a.version,
   'patientName',coalesce(nullif(left(btrim(regexp_replace(a.patient_name,'[[:cntrl:][:space:]]+',' ','g')),255),''),'Paciente'),
   'calendarId',calendar,'googleEventId','a'||replace(a.id::text,'-',''),
   'operation',CASE WHEN a.status='cancelled' THEN 'delete' ELSE 'upsert' END,
   'startsAt',to_char(a.starts_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
   'endsAt',to_char(a.ends_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  clock_timestamp(),'calendar:'||calendar||':'||a.id::text||':v'||a.version::text)
 ON CONFLICT(dedupe_key) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION enqueue_calendar_mirror(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION enqueue_calendar_mirror(uuid) TO citas_app;
CREATE FUNCTION appointment_calendar_enqueue() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  PERFORM enqueue_calendar_mirror(NEW.id);
 ELSIF (NEW.starts_at,NEW.ends_at,NEW.status,NEW.patient_name) IS DISTINCT FROM (OLD.starts_at,OLD.ends_at,OLD.status,OLD.patient_name) THEN
  PERFORM enqueue_calendar_mirror(NEW.id);
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION appointment_calendar_enqueue() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION appointment_calendar_enqueue() TO citas_app;
CREATE TRIGGER appointments_calendar_mirror AFTER INSERT OR UPDATE ON appointments
 FOR EACH ROW EXECUTE FUNCTION appointment_calendar_enqueue();
