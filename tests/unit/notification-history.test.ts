import { describe, it, expect, vi } from "vitest";
import type { Pool } from "pg";
import { getNotificationHistory, listNotificationHistory, retryNotification } from "@/server/services/notification-history";

const id = "11111111-1111-4111-8111-111111111111", attemptId = "22222222-2222-4222-8222-222222222222";
const admin = {id: 12, role: "admin" as const}, patient = {id: 12, role: "patient" as const};
const now = new Date("2026-12-01T12:00:00.000Z");
function row(overrides: Record<string, unknown> = {}) {
  return {
    id, appointment_id: null, kind: "confirmation", channel: "email", recipient: "private@example.invalid",
    status: "failed", delivery_status: "untracked", attempts: 5, max_attempts: 5,
    scheduled_for: now, next_attempt_at: null, created_at: now, terminal_at: now, cancel_requested_at: null,
    last_error_code: "PROVIDER_REJECTED", cursor_at: "2026-12-01T12:00:00.000123Z",
    current_attempt_id: attemptId, ...overrides,
  };
}
function poolWith(...results: unknown[][]) {
  const query = vi.fn(async (sql: string, args?: unknown[]) => { void sql; void args; return {rows: results.shift() ?? []}; });
  const release = vi.fn(), connect = vi.fn(async () => ({query, release}));
  return {pool: {query, connect} as unknown as Pool, query, release, connect};
}
function retryPool(overrides: Record<string, unknown> = {}) {
  return poolWith([], [row({kind: "system_alert", ...overrides})]);
}
describe("notification history authorization and projection", () => {
  it("rejects non-admin calls before reading or writing", async () => {
    const p = poolWith();
    await expect(listNotificationHistory(p.pool, patient, {})).rejects.toMatchObject({code: "FORBIDDEN"});
    await expect(getNotificationHistory(p.pool, patient, id)).rejects.toMatchObject({code: "FORBIDDEN"});
    await expect(retryNotification(p.pool, patient, id, {})).rejects.toMatchObject({code: "FORBIDDEN"});
    expect(p.query).not.toHaveBeenCalled(); expect(p.connect).not.toHaveBeenCalled();
  });
  it("projects masked recipients without raw payload, token or private fields", async () => {
    const p = poolWith([row({payload: {notes: "CLINICAL_SECRET"}, lock_token: "LOCK_SECRET"})]);
    const result = await listNotificationHistory(p.pool, admin, {});
    expect(result.items[0]).toMatchObject({recipient: "p•••@•••", canRetry: true, attempts: 5});
    expect(JSON.stringify(result)).not.toMatch(/private|example.invalid|CLINICAL_SECRET|LOCK_SECRET/);
    const phone = poolWith([row({channel: "whatsapp", recipient: "+34612345678", last_error_code: "email private@example.invalid"})]);
    expect((await listNotificationHistory(phone.pool, admin, {})).items[0]).toMatchObject({recipient: "••••••78", lastErrorCode: "REDACTED_CODE"});
  });
  it("keeps normalized lower-snake engine errors visible instead of redacting all actual failures",async()=>{
    const p=poolWith([row({last_error_code:"ambiguous_provider_result"})]);
    expect((await listNotificationHistory(p.pool,admin,{})).items[0].lastErrorCode).toBe("ambiguous_provider_result");
  });
  it("binds all filters and preserves microseconds in stable keyset pagination", async () => {
    const p = poolWith([row(), row({id: attemptId})], []);
    const filters = {status: "failed", channel: "email", kind: "confirmation", appointmentId: id, from: "2026-01-01T00:00:00Z", to: "2027-01-01T00:00:00Z", limit: 1};
    const first = await listNotificationHistory(p.pool, admin, filters);
    expect(first.items).toHaveLength(1);
    expect(first.nextCursor).toBeTruthy();
    const cursor = JSON.parse(Buffer.from(first.nextCursor!, "base64url").toString());
    expect(cursor.at).toBe("2026-12-01T12:00:00.000123Z");
    await listNotificationHistory(p.pool, admin, {...filters, cursor: first.nextCursor});
    expect(p.query.mock.calls[1][0]).toContain("(created_at,id)<($7::timestamptz,$8::uuid)");
    expect(p.query.mock.calls[1][1]).toEqual(["failed", "email", "confirmation", id, filters.from, filters.to, cursor.at, id, 2]);
    await expect(listNotificationHistory(p.pool, admin, {...filters, status: "accepted", cursor: first.nextCursor})).rejects.toMatchObject({code: "VALIDATION_ERROR"});
    expect(p.query).toHaveBeenCalledTimes(2);
  });
  it.each([
    {limit: 101}, {limit: 0}, {status: "all"}, {channel: "sms"}, {appointmentId: "1 OR 1=1"},
    {recipient: "private"}, {from: "not-a-date"}, {from: "2027-01-01T00:00:00Z", to: "2026-01-01T00:00:00Z"}, {cursor: "!"},
  ])("rejects malformed/unsupported filters %j", async input => {
    const p = poolWith();
    await expect(listNotificationHistory(p.pool, admin, input)).rejects.toThrow();
    expect(p.query).not.toHaveBeenCalled();
  });
  it("detail exposes only allowed payload and audit fields within one snapshot", async () => {
    const p = poolWith([], [row({payload: {appointmentId: id, startsAt: now.toISOString(), clinicTimezone: "Europe/Madrid", offsetMinutes: 120, notes: "CLINICAL_SECRET", patientName: "PRIVATE_NAME", recipient: "private@example.invalid"}})],
      [{id: attemptId, attempt_no: 1, provider_attempt_no: null, started_at: now, authorized_at: null, finished_at: now, outcome: "unknown", error_code: "TIMEOUT"}],
      [{id: "1", attempt_id: attemptId, type: "manual_retry", created_at: now, data: {actorId: 12, reason: "operator_review", acknowledgeDuplicateRisk: true, notes: "CLINICAL_SECRET"}}], []);
    const result = await getNotificationHistory(p.pool, admin, id);
    expect(result.payload).toEqual({appointmentId: id, startsAt: now.toISOString(), clinicTimezone: "Europe/Madrid", offsetMinutes: 120});
    expect(result.events[0].audit).toEqual({actorId: 12, reason: "operator_review", acknowledgeDuplicateRisk: true});
    expect(result.attemptCount).toBe(5); expect(result.attempts).toHaveLength(1);
    expect(JSON.stringify(result)).not.toMatch(/CLINICAL_SECRET|PRIVATE_NAME|private@example.invalid/);
    expect(p.query.mock.calls[0][0]).toBe("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    expect(p.query.mock.calls.at(-1)?.[0]).toBe("COMMIT"); expect(p.release).toHaveBeenCalled();
  });
  it("rolls back missing detail and releases connection", async () => {
    const p = poolWith([], []);
    await expect(getNotificationHistory(p.pool, admin, id)).rejects.toMatchObject({code: "NOT_FOUND"});
    expect(p.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK"); expect(p.release).toHaveBeenCalled();
  });
});
describe("manual retry transaction", () => {
  it.each(["pending", "sending", "accepted", "cancelled", "skipped"])("refuses %s", async status => {
    const p = retryPool({status});
    await expect(retryNotification(p.pool, admin, id, {reason: "operator_review"})).rejects.toMatchObject({code: "NOTIFICATION_STATE_CONFLICT"});
    expect(p.query.mock.calls[1][0]).toContain("FOR UPDATE");
    expect(p.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
    expect(p.query.mock.calls.some(([sql]) => sql.startsWith("UPDATE") || sql.startsWith("INSERT"))).toBe(false);
  });
  it("refuses nonterminal failed and cancelled-intent rows", async () => {
    for (const overrides of [{terminal_at: null}, {cancel_requested_at: now}]) {
      const p = retryPool(overrides);
      await expect(retryNotification(p.pool, admin, id, {reason: "operator_review"})).rejects.toMatchObject({code: "NOTIFICATION_STATE_CONFLICT"});
    }
  });
  it("requires explicit duplicate-risk acknowledgement for unknown", async () => {
    const p = retryPool({status: "unknown"});
    await expect(retryNotification(p.pool, admin, id, {reason: "operator_review"})).rejects.toMatchObject({code: "DUPLICATE_RISK_ACK_REQUIRED"});
    expect(p.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
  });
  it.each([{}, {reason: "personal free text"}, {reason: "operator_review", notes: "PRIVATE"}, {reason: "operator_review", acknowledgeDuplicateRisk: "true"}])("rejects invalid reason/body %j before locking", async input => {
    const p = retryPool();
    await expect(retryNotification(p.pool, admin, id, input)).rejects.toThrow();
    expect(p.connect).not.toHaveBeenCalled();
  });
  it.each([5, 18, 19])("audits and extends budget at attempts=%s, capped at twenty", async attempts => {
    const p = retryPool({status: "unknown", attempts});
    const result = await retryNotification(p.pool, admin, id, {reason: "provider_recovered", acknowledgeDuplicateRisk: true});
    expect(result).toEqual({id, status: "pending", maxAttempts: Math.min(attempts + 5, 20)});
    expect(p.query.mock.calls[2]).toEqual(["INSERT INTO notification_attempt_events(attempt_id,type,data) VALUES($1,'manual_retry',$2)",
      [attemptId, {actorId: 12, reason: "provider_recovered", acknowledgeDuplicateRisk: true}]]);
    expect(p.query.mock.calls[3][0]).toContain("UPDATE recipient_dispatch_state");
    expect(p.query.mock.calls[3][1]).toEqual([attemptId]);
    expect(p.query.mock.calls[4][0]).toContain("current_attempt_id=NULL");
    expect(p.query.mock.calls[4][0]).not.toMatch(/\battempts\s*=/);
    expect(p.query.mock.calls.at(-1)?.[0]).toBe("COMMIT"); expect(p.release).toHaveBeenCalled();
  });
  it("blocks operational ceiling", async () => {
    const p = retryPool({attempts: 20});
    await expect(retryNotification(p.pool, admin, id, {reason: "operator_review"})).rejects.toMatchObject({code: "NOTIFICATION_ATTEMPT_LIMIT"});
  });
  it("does not requeue appointment notices if cancelled, missing or already started", async () => {
    const p = retryPool({kind: "reminder", appointment_id: id});
    await expect(retryNotification(p.pool, admin, id, {reason: "operator_review"})).rejects.toMatchObject({code: "NOTIFICATION_APPOINTMENT_INELIGIBLE"});
    expect(p.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
    expect(p.query.mock.calls.some(([sql]) => sql.startsWith("UPDATE"))).toBe(false);
  });
  it("audits pre-attempt terminal failures in general audit without fabricating an attempt", async () => {
    const p = retryPool({current_attempt_id: null, attempts: 0});
    await expect(retryNotification(p.pool, admin, id, {reason: "contact_corrected"})).resolves.toMatchObject({status: "pending", maxAttempts: 5});
    expect(p.query.mock.calls.some(([sql]) => sql.startsWith("INSERT INTO notification_attempt_events"))).toBe(false);
    expect(p.query.mock.calls.some(([sql]) => sql.startsWith("INSERT INTO audit_events"))).toBe(true);
  });
  it("rolls back if audit insertion fails, never resets before successful audit", async () => {
    const p = retryPool();
    p.query.mockImplementationOnce(async () => ({rows: []})).mockImplementationOnce(async () => ({rows: [row({kind: "system_alert"})]}))
      .mockRejectedValueOnce(new Error("audit unavailable"));
    await expect(retryNotification(p.pool, admin, id, {reason: "operator_review"})).rejects.toThrow("audit unavailable");
    expect(p.query.mock.calls.some(([sql]) => sql.startsWith("UPDATE"))).toBe(false);
    expect(p.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK"); expect(p.release).toHaveBeenCalled();
  });
});
