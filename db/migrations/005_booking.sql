-- DBA provisions pgcrypto and btree_gist before this migration; no elevation.
ALTER TABLE app_settings ADD COLUMN booking_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE consent_records (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id integer NOT NULL REFERENCES users(id),
 purpose text NOT NULL, channel text CHECK(channel IN ('email','whatsapp')),
 policy_version text NOT NULL, action text NOT NULL CHECK(action IN ('grant','withdraw','acknowledge')),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(), source text NOT NULL
);
CREATE INDEX consent_user_idx ON consent_records(user_id);
CREATE TABLE patient_contact_preferences (
 user_id integer REFERENCES users(id), channel text CHECK(channel IN ('email','whatsapp')),
 enabled boolean NOT NULL DEFAULT false, consent_record_id uuid REFERENCES consent_records(id),
 opted_out_at timestamptz, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(user_id,channel)
);
CREATE TABLE time_off (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),resource_id uuid NOT NULL REFERENCES resources(id),
 starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL,reason text CHECK(length(reason)<=500),
 created_by integer NOT NULL REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(ends_at>starts_at),
 EXCLUDE USING gist(resource_id WITH =,tstzrange(starts_at,ends_at,'[)') WITH &&)
);
CREATE TABLE appointments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),patient_id integer NOT NULL REFERENCES users(id),
 resource_id uuid NOT NULL REFERENCES resources(id),starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL,
 duration_minutes integer NOT NULL CHECK(duration_minutes BETWEEN 5 AND 480),
 status text NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed','cancelled','completed','no_show')),
 patient_timezone text NOT NULL,patient_notes text CHECK(length(patient_notes)<=2000),
 admin_notes text CHECK(length(admin_notes)<=4000),is_first_visit boolean,insurance_provider text CHECK(length(insurance_provider)<=120),
 booking_channels text[] NOT NULL CHECK(cardinality(booking_channels)>0 AND booking_channels<@ARRAY['email','whatsapp']::text[]),
 patient_name text NOT NULL,email_snapshot text NOT NULL,phone_snapshot text NOT NULL,
 notification_exception_reason text,version integer NOT NULL DEFAULT 1 CHECK(version>=1),
 rescheduled_from uuid UNIQUE REFERENCES appointments(id),cancelled_at timestamptz,cancelled_by integer REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(ends_at=starts_at+duration_minutes*interval '1 minute'),
 CHECK(status<>'cancelled' OR (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL)),
 EXCLUDE USING gist(resource_id WITH =,tstzrange(starts_at,ends_at,'[)') WITH &&) WHERE(status='confirmed')
);
CREATE INDEX appointments_patient_idx ON appointments(patient_id,starts_at,id);
CREATE INDEX appointments_resource_idx ON appointments(resource_id,starts_at);
CREATE INDEX appointments_status_idx ON appointments(status,starts_at);
CREATE TABLE appointment_events (
 id bigserial PRIMARY KEY,appointment_id uuid NOT NULL REFERENCES appointments(id),actor_id integer NOT NULL REFERENCES users(id),
 type text NOT NULL CHECK(type IN ('created','rescheduled','cancelled','completed','no_show','notification_failed','patient_confirmed')),
 metadata jsonb NOT NULL DEFAULT '{}'::jsonb,created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX appointment_events_appointment_idx ON appointment_events(appointment_id,id);
CREATE TABLE api_idempotency_keys (
 actor_scope text NOT NULL,route_scope text NOT NULL,key text NOT NULL CHECK(length(key) BETWEEN 16 AND 128),
 request_hash text NOT NULL,resource_id uuid NOT NULL REFERENCES appointments(id),response jsonb NOT NULL,http_status integer NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '7 days',
 PRIMARY KEY(actor_scope,route_scope,key)
);
CREATE TABLE notifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),appointment_id uuid REFERENCES appointments(id),event_id bigint REFERENCES appointment_events(id),
 kind text NOT NULL CHECK(kind IN ('confirmation','reminder','cancellation','reschedule','clinic_notice','daily_digest','system_alert')),
 channel text NOT NULL CHECK(channel IN ('email','whatsapp')),recipient text NOT NULL,patient_id integer REFERENCES users(id),
 clinic_contact_id uuid REFERENCES clinic_contacts(id),template text NOT NULL,template_version text,
 payload jsonb NOT NULL,scheduled_for timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','accepted','failed','unknown','cancelled','skipped')),
 delivery_status text NOT NULL DEFAULT 'untracked' CHECK(delivery_status IN ('untracked','pending','delivered','read','bounced','failed','unknown')),
 claims_count integer NOT NULL DEFAULT 0 CHECK(claims_count>=0),attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 max_attempts integer NOT NULL DEFAULT 5 CHECK(max_attempts>0),next_attempt_at timestamptz,lease_expires_at timestamptz,
 lock_token uuid,current_attempt_id uuid,accepted_at timestamptz,delivered_at timestamptz,read_at timestamptz,external_message_id text,
 cancel_requested_at timestamptz,terminal_at timestamptz,terminal_reason text,last_error_code text,
 dedupe_key text NOT NULL UNIQUE,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX notifications_claim_idx ON notifications(next_attempt_at,scheduled_for,id) WHERE status IN ('pending','failed') AND terminal_at IS NULL;
CREATE INDEX notifications_appointment_idx ON notifications(appointment_id,status,id);
CREATE INDEX notifications_lease_idx ON notifications(lease_expires_at) WHERE status='sending';
CREATE INDEX notifications_external_idx ON notifications(external_message_id);
CREATE TABLE notification_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),notification_id uuid NOT NULL REFERENCES notifications(id),
 attempt_no integer NOT NULL CHECK(attempt_no>0),provider_attempt_no integer CHECK(provider_attempt_no>0),lock_token uuid NOT NULL UNIQUE,
 started_at timestamptz NOT NULL DEFAULT clock_timestamp(),authorized_at timestamptz,finished_at timestamptz,
 outcome text NOT NULL CHECK(outcome IN ('claimed','authorized','accepted','rejected','skipped','unknown')),
 error_code text,provider text,external_message_id text,template_version text,
 UNIQUE(notification_id,attempt_no),UNIQUE(notification_id,provider_attempt_no)
);
ALTER TABLE notifications ADD CONSTRAINT notification_current_attempt_fk FOREIGN KEY(current_attempt_id) REFERENCES notification_attempts(id);
CREATE TABLE notification_attempt_events (
 id bigserial PRIMARY KEY,attempt_id uuid NOT NULL REFERENCES notification_attempts(id),type text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),callback_event_id text UNIQUE,body_hash text,data jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX attempt_events_attempt_idx ON notification_attempt_events(attempt_id,id);
CREATE TABLE integration_inbox (
 source text NOT NULL,event_id text NOT NULL,body_hash text NOT NULL,type text NOT NULL,correlation_id text,
 result jsonb NOT NULL,http_status integer NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(source,event_id)
);
CREATE TABLE recipient_dispatch_state (
 channel text NOT NULL,recipient_key text NOT NULL,next_allowed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 active_attempt_id uuid REFERENCES notification_attempts(id),lease_expires_at timestamptz,PRIMARY KEY(channel,recipient_key)
);
CREATE TABLE dispatcher_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),started_at timestamptz NOT NULL DEFAULT clock_timestamp(),finished_at timestamptz,
 status text NOT NULL,counts jsonb NOT NULL DEFAULT '{}'::jsonb,error_code text
);
CREATE TABLE api_rate_limits (
 key text PRIMARY KEY,window_start timestamptz NOT NULL,count integer NOT NULL CHECK(count>0)
);
GRANT SELECT,INSERT,UPDATE ON appointments,time_off,patient_contact_preferences,api_idempotency_keys,notifications,notification_attempts,integration_inbox,recipient_dispatch_state,dispatcher_runs,api_rate_limits TO citas_app;
GRANT SELECT,INSERT ON consent_records,appointment_events,notification_attempt_events TO citas_app;
GRANT USAGE ON SEQUENCE appointment_events_id_seq,notification_attempt_events_id_seq TO citas_app;
-- Configuration writes remain confined to Scheduling's lock protocol.
GRANT UPDATE ON app_settings,resources TO citas_app;
GRANT INSERT,UPDATE,DELETE ON availability_rules TO citas_app;
CREATE FUNCTION agenda_invalidate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM pg_notify('agenda_changed',json_build_object('type',TG_TABLE_NAME)::text); RETURN NULL; END $$;
CREATE TRIGGER appointments_notify AFTER INSERT OR UPDATE ON appointments FOR EACH STATEMENT EXECUTE FUNCTION agenda_invalidate();
CREATE TRIGGER time_off_notify AFTER INSERT OR UPDATE OR DELETE ON time_off FOR EACH STATEMENT EXECUTE FUNCTION agenda_invalidate();
CREATE TRIGGER resources_notify AFTER INSERT OR UPDATE ON resources FOR EACH STATEMENT EXECUTE FUNCTION agenda_invalidate();
CREATE TRIGGER rules_notify AFTER INSERT OR UPDATE OR DELETE ON availability_rules FOR EACH STATEMENT EXECUTE FUNCTION agenda_invalidate();
