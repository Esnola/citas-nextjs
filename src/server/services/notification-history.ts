import "server-only";
import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import { fail } from "./errors";
import type { Actor } from "./scheduling";

const statuses = ["pending", "sending", "accepted", "failed", "unknown", "cancelled", "skipped"] as const;
const kinds = ["confirmation", "reminder", "cancellation", "reschedule", "clinic_notice", "daily_digest", "system_alert", "conversation_reply", "calendar_mirror"] as const;
const reasonSchema = z.enum(["operator_review", "provider_recovered", "contact_corrected"]);
const querySchema = z.object({
  status: z.enum(statuses).optional(),
  channel: z.enum(["email", "whatsapp", "calendar"]).optional(),
  kind: z.enum(kinds).optional(),
  appointmentId: z.uuid().optional(),
  from: z.iso.datetime({offset: true}).optional(),
  to: z.iso.datetime({offset: true}).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(1024).optional(),
}).strict().refine(q => !q.from || !q.to || Date.parse(q.from) < Date.parse(q.to));
const cursorSchema = z.object({
  at: z.iso.datetime(), id: z.uuid(), filter: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
const retrySchema = z.object({
  reason: reasonSchema,
  acknowledgeDuplicateRisk: z.boolean().default(false),
}).strict();
const nullableDate = z.date().nullable();
const rowSchema = z.object({
  id: z.uuid(), appointment_id: z.uuid().nullable(), kind: z.enum(kinds),
  channel: z.enum(["email", "whatsapp", "calendar"]), recipient: z.string(),
  status: z.enum(statuses), delivery_status: z.string(),
  attempts: z.number().int(), max_attempts: z.number().int(),
  scheduled_for: z.date(), next_attempt_at: nullableDate, created_at: z.date(),
  terminal_at: nullableDate, cancel_requested_at: nullableDate, last_error_code: z.string().nullable(),
  cursor_at: z.string(),
});
const columns = `id,appointment_id,kind,channel,recipient,status,delivery_status,attempts,max_attempts,
  scheduled_for,next_attempt_at,created_at,terminal_at,cancel_requested_at,last_error_code,
  to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at`;
function admin(actor: Actor) {
  if (actor.role !== "admin") fail("FORBIDDEN", 403);
}
function code(value: string | null) {
  return value === null ? null : /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(value) ? value : "REDACTED_CODE";
}
function mask(recipient: string, channel: string) {
  if (channel === "calendar") return "Calendario configurado";
  // Never disclose a full domain, phone prefix or a one-character email local part.
  if (channel === "email") return `${recipient.length > 3 ? recipient[0] : ""}•••@•••`;
  return `••••••${recipient.replace(/\D/g, "").slice(-2)}`;
}
function summary(row: z.infer<typeof rowSchema>) {
  return {
    id: row.id, appointmentId: row.appointment_id, kind: row.kind, channel: row.channel,
    recipient: mask(row.recipient, row.channel), status: row.status, deliveryStatus: row.delivery_status,
    attempts: row.attempts, maxAttempts: row.max_attempts,
    scheduledFor: row.scheduled_for.toISOString(), nextAttemptAt: row.next_attempt_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(), terminalAt: row.terminal_at?.toISOString() ?? null,
    lastErrorCode: code(row.last_error_code),
    canRetry: (row.status === "unknown" || (row.status === "failed" && row.terminal_at !== null)) && row.attempts < 20 && !row.cancel_requested_at,
  };
}
export async function listNotificationHistory(pool: Pool, actor: Actor, input: unknown) {
  admin(actor);
  const {cursor, ...q} = querySchema.parse(input);
  const filter = createHash("sha256").update(JSON.stringify(q)).digest("hex");
  let after: z.infer<typeof cursorSchema> | undefined;
  if (cursor) {
    try {
      if (!/^[A-Za-z0-9_-]+$/.test(cursor)) fail("VALIDATION_ERROR", 422);
      after = cursorSchema.parse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")));
      if (after.filter !== filter) fail("VALIDATION_ERROR", 422);
    } catch { fail("VALIDATION_ERROR", 422); }
  }
  const args: unknown[] = [];
  const clauses: string[] = [];
  function where(column: string, op: string, value: unknown) {
    args.push(value); clauses.push(`${column}${op}$${args.length}`);
  }
  if (q.status) where("status", "=", q.status);
  if (q.channel) where("channel", "=", q.channel);
  if (q.kind) where("kind", "=", q.kind);
  if (q.appointmentId) where("appointment_id", "=", q.appointmentId);
  if (q.from) where("created_at", ">=", q.from);
  if (q.to) where("created_at", "<", q.to);
  if (after) {
    args.push(after.at, after.id);
    clauses.push(`(created_at,id)<($${args.length - 1}::timestamptz,$${args.length}::uuid)`);
  }
  args.push(q.limit + 1);
  const rows = z.array(rowSchema).parse((await pool.query(
    `SELECT ${columns} FROM notifications ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
     ORDER BY created_at DESC,id DESC LIMIT $${args.length}`, args,
  )).rows);
  const page = rows.slice(0, q.limit), last = page.at(-1);
  return {
    items: page.map(summary),
    nextCursor: rows.length > q.limit && last
      ? Buffer.from(JSON.stringify({at: last.cursor_at, id: last.id, filter})).toString("base64url") : null,
  };
}
// Payload is an explicit operational allowlist, never raw JSON or clinical notes.
function safePayload(payload: unknown) {
  const source = z.record(z.string(), z.unknown()).safeParse(payload);
  if (!source.success) return {};
  const allowed: Record<string, unknown> = {};
  const fields = {
    appointmentId: z.uuid(), startsAt: z.iso.datetime(), endsAt: z.iso.datetime(),
    clinicTimezone: z.string().max(64).regex(/^[A-Za-z_+-]+(?:\/[A-Za-z_+-]+)*$/),
    patientTimezone: z.string().max(64).regex(/^[A-Za-z_+-]+(?:\/[A-Za-z_+-]+)*$/),
    offsetMinutes: z.number().int().min(0).max(525600),
  };
  for (const [key, schema] of Object.entries(fields)) {
    const value = schema.safeParse(source.data[key]);
    if (value.success) allowed[key] = value.data;
  }
  return allowed;
}
export async function getNotificationHistory(pool: Pool, actor: Actor, rawId: string) {
  admin(actor);
  const id = z.uuid().parse(rawId), c = await pool.connect();
  try {
    // One snapshot: a dispatcher cannot split the notification and its attempt timeline.
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const found = (await c.query(`SELECT ${columns},payload FROM notifications WHERE id=$1`, [id])).rows[0];
    if (!found) fail("NOT_FOUND", 404);
    const row = rowSchema.parse(found);
    const attempts = z.array(z.object({
      id: z.uuid(), attempt_no: z.number().int(), provider_attempt_no: z.number().int().nullable(),
      started_at: z.date(), authorized_at: nullableDate, finished_at: nullableDate,
      outcome: z.string(), error_code: z.string().nullable(),
    })).parse((await c.query(`SELECT id,attempt_no,provider_attempt_no,started_at,authorized_at,finished_at,outcome,error_code
      FROM notification_attempts WHERE notification_id=$1 ORDER BY attempt_no DESC,id DESC LIMIT 100`, [id])).rows);
    const events = z.array(z.object({
      id: z.string(), attempt_id: z.uuid(), type: z.string(), data: z.unknown(), created_at: z.date(),
    })).parse((await c.query(`SELECT e.id::text,e.attempt_id,e.type,e.data,e.created_at FROM notification_attempt_events e
      JOIN notification_attempts a ON a.id=e.attempt_id WHERE a.notification_id=$1
      ORDER BY e.id DESC LIMIT 200`, [id])).rows);
    await c.query("COMMIT");
    return {
      ...summary(row), attemptCount: row.attempts, payload: safePayload(found.payload),
      attempts: attempts.reverse().map(a => ({
        id: a.id, attemptNo: a.attempt_no, providerAttemptNo: a.provider_attempt_no,
        startedAt: a.started_at.toISOString(), authorizedAt: a.authorized_at?.toISOString() ?? null,
        finishedAt: a.finished_at?.toISOString() ?? null, outcome: a.outcome, errorCode: code(a.error_code),
      })),
      events: events.map(e => {
        const audit = z.object({reason: reasonSchema, actorId: z.number().int().positive(), acknowledgeDuplicateRisk: z.boolean()}).safeParse(e.data);
        return {
          id: e.id, attemptId: e.attempt_id,
          type: /^[a-z_]{1,64}$/.test(e.type) ? e.type : "redacted_event",
          createdAt: e.created_at.toISOString(),
          ...(e.type === "manual_retry" && audit.success ? {audit: audit.data} : {}),
        };
      }),
      timelineLimit: {attempts: 100, events: 200},
    };
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}
export async function retryNotification(pool: Pool, actor: Actor, rawId: string, input: unknown) {
  admin(actor);
  const id = z.uuid().parse(rawId), request = retrySchema.parse(input);
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const row = z.object({
      status: z.enum(statuses), terminal_at: nullableDate, attempts: z.number().int(),
      current_attempt_id: z.uuid().nullable(), cancel_requested_at: nullableDate,
      kind: z.enum(kinds), appointment_id: z.uuid().nullable(),
    }).optional().parse((await c.query(
      "SELECT status,terminal_at,attempts,current_attempt_id,cancel_requested_at,kind,appointment_id FROM notifications WHERE id=$1 FOR UPDATE", [id],
    )).rows[0]);
    if (!row) fail("NOT_FOUND", 404);
    if (!(row.status === "unknown" || (row.status === "failed" && row.terminal_at !== null)) || row.cancel_requested_at) {
      fail("NOTIFICATION_STATE_CONFLICT");
    }
    if (row.status === "unknown" && !request.acknowledgeDuplicateRisk) fail("DUPLICATE_RISK_ACK_REQUIRED", 422);
    if (row.attempts >= 20) fail("NOTIFICATION_ATTEMPT_LIMIT");
    if (["confirmation", "reminder", "reschedule"].includes(row.kind)) {
      const valid = row.appointment_id && (await c.query(
        "SELECT id FROM appointments WHERE id=$1 AND status='confirmed' AND starts_at>clock_timestamp()", [row.appointment_id],
      )).rows.length > 0;
      if (!valid) fail("NOTIFICATION_APPOINTMENT_INELIGIBLE");
    }
    if (row.current_attempt_id) await c.query(
      "INSERT INTO notification_attempt_events(attempt_id,type,data) VALUES($1,'manual_retry',$2)",
      [row.current_attempt_id, {actorId: actor.id, reason: request.reason, acknowledgeDuplicateRisk: request.acknowledgeDuplicateRisk}],
    );
    // Engine lock order is notification -> attempt -> recipient; no reverse lock here.
    if (row.status === "unknown" && row.current_attempt_id) await c.query(
      `UPDATE recipient_dispatch_state SET active_attempt_id=NULL,lease_expires_at=NULL,
       next_allowed_at=GREATEST(next_allowed_at,clock_timestamp()+interval '1 second')
       WHERE active_attempt_id=$1`, [row.current_attempt_id],
    );
    // Fence late callbacks from the previous attempt. Keep counters monotonic.
    const maxAttempts = Math.min(row.attempts + 5, 20);
    await c.query(`UPDATE notifications SET status='pending',max_attempts=$2,next_attempt_at=clock_timestamp(),
      terminal_at=NULL,terminal_reason=NULL,last_error_code=NULL,current_attempt_id=NULL,lock_token=NULL,
      lease_expires_at=NULL,external_message_id=NULL,accepted_at=NULL,delivered_at=NULL,read_at=NULL,
      delivery_status='untracked',updated_at=clock_timestamp() WHERE id=$1`, [id, maxAttempts]);
    await c.query("INSERT INTO audit_events(actor_id,action,entity,entity_id,changes) VALUES($1,'notification.manual_retry','notification',$2,$3)",
      [actor.id,id,{reason:request.reason,acknowledgeDuplicateRisk:request.acknowledgeDuplicateRisk,previousStatus:row.status,maxAttempts}]);
    await c.query("COMMIT");
    return {id, status: "pending" as const, maxAttempts};
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}
export type NotificationHistoryPage = Awaited<ReturnType<typeof listNotificationHistory>>;
export type NotificationHistoryDetail = Awaited<ReturnType<typeof getNotificationHistory>>;
