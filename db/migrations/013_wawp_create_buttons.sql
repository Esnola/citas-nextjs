-- Fase 5b: new immutable migration. No sends, flags or queued snapshot changes.
ALTER TABLE appointment_message_responses DROP CONSTRAINT appointment_message_responses_action_check;
ALTER TABLE appointment_message_responses ADD CONSTRAINT appointment_message_responses_action_check
 CHECK(action IN ('reply','confirm','cambiar','anular'));

ALTER TABLE appointment_events DROP CONSTRAINT appointment_events_type_check;
ALTER TABLE appointment_events ADD CONSTRAINT appointment_events_type_check
 CHECK(type IN ('created','rescheduled','cancelled','completed','no_show','notification_failed','patient_confirmed','change_requested'));

-- One request per appointment, shared by actual calendar opens and WhatsApp.
-- Reloads, provider retries and button->link do not notify the clinic twice.
CREATE TABLE appointment_change_requests (
 appointment_id uuid PRIMARY KEY REFERENCES appointments(id),
 source text NOT NULL CHECK(source IN ('link','whatsapp')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
GRANT SELECT,INSERT ON appointment_change_requests TO citas_app;

-- Change only the WhatsApp template assigned to Crear cita. If it is also
-- assigned elsewhere, clone before updating so Modificar/Cancelar are untouched.
DO $$
DECLARE
 current_id uuid;
 target_id uuid;
 options jsonb := '[{"label":"Cambiar cita","reply":"Elige un nuevo día y hora desde el enlace de gestión de tu cita.","action":"cambiar","description":"Elegir otro día y hora"},{"label":"Anular cita","reply":"Tu cita ha sido anulada.","action":"anular","description":"Cancelar esta cita"}]'::jsonb;
BEGIN
 SELECT template_id INTO current_id FROM message_template_assignments
  WHERE kind='confirmation' AND channel='whatsapp' FOR UPDATE;
 IF current_id IS NULL THEN RETURN; END IF;
 target_id := current_id;
 IF EXISTS(SELECT 1 FROM message_template_assignments WHERE template_id=current_id
   AND NOT(kind='confirmation' AND channel='whatsapp')) THEN
  INSERT INTO message_templates(name,kind,channel,subject,body,buttons,interactive,list,version,updated_by)
   SELECT left(name,78)||' · Crear cita', 'confirmation',channel,subject,body,options,true,list,version+1,updated_by
   FROM message_templates WHERE id=current_id RETURNING id INTO target_id;
  UPDATE message_template_assignments SET template_id=target_id,version=version+1
   WHERE kind='confirmation' AND channel='whatsapp';
 ELSE
  UPDATE message_templates SET buttons=options,interactive=true,version=version+1,updated_at=clock_timestamp()
   WHERE id=target_id;
 END IF;
END $$;
