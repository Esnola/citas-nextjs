-- Additive phase 4b; previous migrations stay immutable. Does not enable transport.
ALTER TABLE message_templates ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE message_templates ADD COLUMN name text NOT NULL DEFAULT 'Plantilla';
UPDATE message_templates SET name=CASE kind WHEN 'confirmation' THEN 'Crear cita' WHEN 'reschedule' THEN 'Modificar cita'
  ELSE 'Cancelar cita' END || ' · ' || CASE channel WHEN 'email' THEN 'Correo' ELSE 'WhatsApp' END;
ALTER TABLE message_templates ADD COLUMN interactive boolean NOT NULL DEFAULT false;
ALTER TABLE message_templates ADD COLUMN list jsonb NOT NULL DEFAULT
  '{"title":"Gestión de cita","footer":"Selecciona una opción","button":"Responder","section":"Tu cita"}'::jsonb;
ALTER TABLE message_templates DROP CONSTRAINT message_templates_pkey;
ALTER TABLE message_templates ADD PRIMARY KEY(id);
ALTER TABLE message_templates ADD UNIQUE(id,channel);
ALTER TABLE message_templates DROP CONSTRAINT message_templates_kind_check;
ALTER TABLE message_templates ADD CONSTRAINT message_templates_kind_check CHECK(kind IN ('confirmation','reschedule','cancellation','reminder'));
ALTER TABLE message_templates ADD CONSTRAINT message_templates_name_check CHECK(length(name) BETWEEN 1 AND 100);
ALTER TABLE message_templates ADD CONSTRAINT message_templates_list_check CHECK(jsonb_typeof(list)='object');
ALTER TABLE message_templates ADD CONSTRAINT message_templates_interactive_check CHECK(channel='whatsapp' OR NOT interactive);

INSERT INTO message_templates(name,kind,channel,subject,body)
SELECT 'Recordatorio · '||CASE channel WHEN 'email' THEN 'Correo' ELSE 'WhatsApp' END,
  'reminder',channel,'Recordatorio de cita',
  '{{patientName}}, te recordamos tu cita en {{clinicName}} el {{dateLabel}} a las {{timeLabel}}. Dirección: {{clinicAddress}}. Puedes gestionar tu cita aquí: {{manageUrl}}'
FROM (VALUES ('email'),('whatsapp')) AS c(channel);
CREATE TABLE message_template_assignments (
  kind text NOT NULL CHECK(kind IN ('confirmation','reschedule','cancellation','reminder')),
  channel text NOT NULL CHECK(channel IN ('email','whatsapp')),
  template_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  PRIMARY KEY(kind,channel),
  FOREIGN KEY(template_id,channel) REFERENCES message_templates(id,channel)
);
INSERT INTO message_template_assignments(kind,channel,template_id) SELECT kind,channel,id FROM message_templates;
-- As in the reference: attendance and a request to change, never automatic rebooking.
ALTER TABLE appointments ADD COLUMN patient_confirmed_at timestamptz;
ALTER TABLE appointments ADD COLUMN reschedule_requested_at timestamptz;
ALTER TABLE conversation_messages ADD COLUMN selected_row_id text CHECK(length(selected_row_id)<=160);
CREATE TABLE appointment_message_responses (
  prompt_id uuid PRIMARY KEY REFERENCES conversation_messages(id),
  inbound_id uuid NOT NULL UNIQUE REFERENCES conversation_messages(id),
  appointment_id uuid NOT NULL REFERENCES appointments(id),
  action text NOT NULL CHECK(action IN ('reply','confirm','cambiar')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
GRANT INSERT,DELETE ON message_templates TO citas_app;
GRANT SELECT,UPDATE ON message_template_assignments TO citas_app;
GRANT SELECT,INSERT ON appointment_message_responses TO citas_app;
