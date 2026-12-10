-- Additive and immutable. Apply only with citas_migrator, never citas_app.
-- No transport flags, workflow activation or changes to previous migrations.
CREATE TABLE message_templates (
 kind text NOT NULL CHECK(kind IN ('confirmation','reschedule','cancellation')),
 channel text NOT NULL CHECK(channel IN ('whatsapp','email')),
 subject text NOT NULL CHECK(length(subject) BETWEEN 1 AND 120 AND subject !~ E'[\\r\\n]'),
 body text NOT NULL CHECK(length(body) BETWEEN 1 AND 999),
 buttons jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(buttons)='array' AND jsonb_array_length(buttons)<=3),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 updated_by integer REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(kind,channel), CHECK(channel='whatsapp' OR buttons='[]'::jsonb)
);
-- Anexo A exactly for confirmation/cancellation. The brief has no reschedule
-- template: its administrative adaptation is recorded in docs/PHASE4_MESSAGES.md.
INSERT INTO message_templates(kind,channel,subject,body)
SELECT t.kind,c.channel,t.subject,t.body FROM (VALUES
 ('confirmation','Cita confirmada',E'¡Listo, {{patientName}}! Tu cita en {{clinicName}} está confirmada para el {{dateLabel}} a las {{timeLabel}}.\nTe esperamos en {{clinicAddress}}. Llega 10 minutos antes.\nPuedes reprogramar o cancelar aquí: {{manageUrl}}'),
 ('reschedule','Cita modificada',E'{{patientName}}, hemos modificado tu cita en {{clinicName}} para el {{dateLabel}} a las {{timeLabel}}.\nTe esperamos en {{clinicAddress}}. Llega 10 minutos antes.\nPuedes reprogramar o cancelar aquí: {{manageUrl}}'),
 ('cancellation','Cita cancelada','{{patientName}}, hemos cancelado tu cita del {{dateLabel}} a las {{timeLabel}}. Si quieres, puedes pedir otra aquí: {{manageUrl}}')
) AS t(kind,subject,body) CROSS JOIN (VALUES ('whatsapp'),('email')) AS c(channel);

CREATE TABLE conversations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 provider_chat_id text NOT NULL UNIQUE CHECK(provider_chat_id ~ '^[1-9][0-9]{7,14}@c[.]us$'),
 phone text NOT NULL UNIQUE CHECK(phone ~ '^\+[1-9][0-9]{7,14}$'),
 -- Phone is not an appointment identifier. A patient association must be
 -- unambiguous and is rechecked before each send; never infer an appointment.
 patient_id integer REFERENCES users(id), display_name text CHECK(length(display_name)<=100),
 last_message_at timestamptz, last_inbound_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX conversations_recent_idx ON conversations(last_message_at DESC NULLS LAST,id);
ALTER TABLE notifications ADD COLUMN rendered_content jsonb;
ALTER TABLE notifications ADD COLUMN conversation_id uuid REFERENCES conversations(id);
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK(kind IN
 ('confirmation','reminder','cancellation','reschedule','clinic_notice','daily_digest','system_alert','conversation_reply'));
ALTER TABLE notifications ADD CONSTRAINT conversation_reply_contract CHECK
 (kind<>'conversation_reply' OR (channel='whatsapp' AND conversation_id IS NOT NULL AND patient_id IS NOT NULL AND rendered_content IS NOT NULL));

CREATE TABLE conversation_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 conversation_id uuid NOT NULL REFERENCES conversations(id),
 external_message_id text UNIQUE CHECK(length(external_message_id) BETWEEN 1 AND 256),
 notification_id uuid UNIQUE REFERENCES notifications(id),
 direction text NOT NULL CHECK(direction IN ('inbound','outbound')),
 body text NOT NULL CHECK(length(body) BETWEEN 1 AND 10000),
 message_type text NOT NULL DEFAULT 'chat' CHECK(message_type IN ('chat','unsupported')),
 source text NOT NULL CHECK(source IN ('app','wawp_sync','wawp_webhook')),
 CHECK(source<>'app' OR direction='outbound'),
 sent_at timestamptz NOT NULL,
 status text NOT NULL CHECK(status IN ('received','queued','accepted','unknown','failed','skipped','cancelled','imported')),
 reply_buttons jsonb NOT NULL DEFAULT '[]'::jsonb,
 reply_to_message_id uuid REFERENCES conversation_messages(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX conversation_messages_thread_idx ON conversation_messages(conversation_id,sent_at DESC,id DESC);
CREATE UNIQUE INDEX conversation_single_auto_reply_idx ON conversation_messages(reply_to_message_id)
 WHERE source='app' AND direction='outbound' AND reply_to_message_id IS NOT NULL;

CREATE TABLE conversation_sync_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 request_key uuid NOT NULL UNIQUE, requested_by integer NOT NULL REFERENCES users(id),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','dispatching','completed','failed','unknown')),
 chat_offset integer NOT NULL DEFAULT 0 CHECK(chat_offset BETWEEN 0 AND 100000),
 message_offset integer NOT NULL DEFAULT 0 CHECK(message_offset BETWEEN 0 AND 100000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),dispatched_at timestamptz,completed_at timestamptz,
 last_error_code text CHECK(length(last_error_code)<=80)
);
CREATE INDEX conversation_sync_pending_idx ON conversation_sync_requests(created_at) WHERE status='pending';
GRANT SELECT,UPDATE ON message_templates TO citas_app;
GRANT SELECT,INSERT,UPDATE ON conversations,conversation_messages,conversation_sync_requests TO citas_app;
GRANT DELETE ON conversation_messages TO citas_app;
-- No DDL, ownership, default privileges or CREATE permission for the runtime.
