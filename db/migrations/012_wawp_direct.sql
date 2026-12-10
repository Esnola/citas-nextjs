-- Additive phase 5. No sends, secret values or modifications to queued snapshots.
-- Receipts may arrive before send/result; retain exact external identity for joining.
CREATE TABLE wawp_message_receipts (
  external_message_id text PRIMARY KEY CHECK(length(external_message_id) BETWEEN 1 AND 256),
  provider_chat_id text NOT NULL CHECK(provider_chat_id ~ '^[1-9][0-9]{7,14}@c[.]us$'),
  ack smallint NOT NULL CHECK(ack BETWEEN -1 AND 4),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
GRANT SELECT,INSERT,UPDATE ON wawp_message_receipts TO citas_app;

-- Existing catalogue controls list/text, labels, descriptions and actions.
-- Only seed uncustomized, assigned create/modify templates. Cancellation is a
-- terminal booking: offering Confirm/Change there would imply a nonexistent action.
UPDATE message_templates t SET interactive=true,
  buttons='[{"label":"Confirmar cita","reply":"Gracias, hemos registrado tu confirmación.","action":"confirm","description":"Confirmar asistencia"},{"label":"Cambiar cita","reply":"Hemos registrado tu solicitud de cambio. Contacta con la clínica para acordar otra fecha.","action":"cambiar","description":"Solicitar otra fecha"}]'::jsonb,
  version=t.version+1,updated_at=clock_timestamp()
WHERE t.channel='whatsapp' AND NOT t.interactive AND t.buttons='[]'::jsonb
  AND EXISTS(SELECT 1 FROM message_template_assignments a WHERE a.template_id=t.id AND a.channel='whatsapp' AND a.kind IN ('confirmation','reschedule'))
  AND NOT EXISTS(SELECT 1 FROM message_template_assignments a WHERE a.template_id=t.id AND a.kind='cancellation');
