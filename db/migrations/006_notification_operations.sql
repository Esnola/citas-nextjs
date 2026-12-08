-- Additive only: 001-005 remain immutable. No enablement or recipient changes.
CREATE INDEX integration_inbox_retention_idx ON integration_inbox(created_at);
CREATE INDEX recipient_dispatch_lease_idx ON recipient_dispatch_state(lease_expires_at) WHERE active_attempt_id IS NOT NULL;
CREATE INDEX dispatcher_runs_started_idx ON dispatcher_runs(started_at DESC);
CREATE INDEX notification_attempts_unfinished_idx ON notification_attempts(notification_id,started_at) WHERE finished_at IS NULL;
CREATE INDEX notifications_history_idx ON notifications(created_at DESC,id DESC);
