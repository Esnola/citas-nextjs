import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { migrate } from "../../db/runner";
import { seed } from "../../db/seeds";
import { openTestDatabases, readTestDatabaseConfig } from "../helpers/test-database";
import { getNotificationHistory, listNotificationHistory, retryNotification } from "@/server/services/notification-history";

const integration = readTestDatabaseConfig(process.env) ? describe : describe.skip;
integration("notification history real PostgreSQL, application role", () => {
  let app: Pool, migrator: Pool;
  const ids: string[] = [], recipientKeys: string[] = [];
  const actor = {id: 0, role: "admin" as const};
  beforeAll(async () => {
    // Validate both URLs and actual DB names before any migration or fixture write.
    const databases = await openTestDatabases(process.env);
    app = databases.app; migrator = databases.migrator;
    await migrate(migrator, "db/migrations"); await seed(migrator);
    actor.id=(await migrator.query(`INSERT INTO users(name,email,"emailVerified",role) VALUES('Operator fixture',$1,now(),'admin') RETURNING id`,[randomUUID()+"@example.invalid"])).rows[0].id;
  });
  afterAll(async () => {
    try{if (migrator) {
      await migrator.query("DELETE FROM recipient_dispatch_state WHERE recipient_key=ANY($1::text[])", [recipientKeys]);
      await migrator.query("DELETE FROM notification_attempt_events WHERE attempt_id IN (SELECT id FROM notification_attempts WHERE notification_id=ANY($1::uuid[]))", [ids]);
      await migrator.query("UPDATE notifications SET current_attempt_id=NULL WHERE id=ANY($1::uuid[])", [ids]);
      await migrator.query("DELETE FROM notification_attempts WHERE notification_id=ANY($1::uuid[])", [ids]);
      await migrator.query("DELETE FROM notifications WHERE id=ANY($1::uuid[])", [ids]);
      if(actor.id){await migrator.query("DELETE FROM audit_events WHERE actor_id=$1",[actor.id]);await migrator.query("DELETE FROM users WHERE id=$1",[actor.id]);}
    }}finally{await Promise.allSettled([app?.end(), migrator?.end()]);}
  });
  async function fixture(status = "failed", attempts = 5, terminal = true) {
    const id = randomUUID(), attemptId = randomUUID();
    ids.push(id);
    await migrator.query(`INSERT INTO notifications(id,kind,channel,recipient,template,payload,scheduled_for,status,attempts,max_attempts,terminal_at,dedupe_key)
      VALUES($1::uuid,'system_alert','email','fixture@example.invalid','system_alert',$2,now(),$3,$4,5,CASE WHEN $5 THEN now() END,$1::uuid::text)`,
      [id, {notes: "CLINICAL_SECRET", recipient: "PRIVATE_SECRET", startsAt: "2026-12-01T12:00:00Z"}, status, attempts, terminal]);
    await migrator.query(`INSERT INTO notification_attempts(id,notification_id,attempt_no,provider_attempt_no,lock_token,outcome)
      VALUES($1,$2,1,1,$3,$4)`, [attemptId, id, randomUUID(), status === "unknown" ? "unknown" : "rejected"]);
    await migrator.query("UPDATE notifications SET current_attempt_id=$2 WHERE id=$1", [id, attemptId]);
    return {id, attemptId};
  }
  it("two concurrent manual retries yield one queue transition and one immutable audit event", async () => {
    const {id, attemptId} = await fixture();
    const results = await Promise.allSettled(Array.from({length: 2}, () => retryNotification(app, actor, id, {reason: "operator_review"})));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find(r => r.status === "rejected")).toMatchObject({reason: {code: "NOTIFICATION_STATE_CONFLICT"}});
    const row = (await app.query("SELECT status,attempts,max_attempts,current_attempt_id,terminal_at FROM notifications WHERE id=$1", [id])).rows[0];
    expect(row).toMatchObject({status: "pending", attempts: 5, max_attempts: 10, current_attempt_id: null, terminal_at: null});
    const events = (await app.query("SELECT type,data FROM notification_attempt_events WHERE attempt_id=$1", [attemptId])).rows;
    expect(events).toEqual([{type: "manual_retry", data: {reason: "operator_review", actorId: actor.id, acknowledgeDuplicateRisk: false}}]);
    expect((await app.query("SELECT * FROM audit_events WHERE entity_id=$1 AND action='notification.manual_retry'",[id])).rowCount).toBe(1);
    await expect(app.query("UPDATE notification_attempt_events SET type='tamper' WHERE attempt_id=$1", [attemptId])).rejects.toMatchObject({code: "42501"});
  });
  it("unknown stays fenced without explicit risk; reviewed retry releases only its recipient claim", async () => {
    const {id, attemptId} = await fixture("unknown", 18);
    const key = randomUUID();
    recipientKeys.push(key);
    await migrator.query("INSERT INTO recipient_dispatch_state(channel,recipient_key,active_attempt_id) VALUES('email',$1,$2)", [key, attemptId]);
    await expect(retryNotification(app, actor, id, {reason: "provider_recovered"})).rejects.toMatchObject({code: "DUPLICATE_RISK_ACK_REQUIRED"});
    expect((await app.query("SELECT active_attempt_id FROM recipient_dispatch_state WHERE recipient_key=$1", [key])).rows[0].active_attempt_id).toBe(attemptId);
    await expect(retryNotification(app, actor, id, {reason: "provider_recovered", acknowledgeDuplicateRisk: true})).resolves.toMatchObject({maxAttempts: 20});
    expect((await app.query("SELECT active_attempt_id,lease_expires_at,next_allowed_at>now() AS throttled FROM recipient_dispatch_state WHERE recipient_key=$1", [key])).rows[0]).toEqual({active_attempt_id: null, lease_expires_at: null, throttled: true});
  });
  it("refuses failed nonterminal and accepted; invalid audit body cannot change state", async () => {
    for (const [status, terminal] of [["failed", false], ["accepted", true]] as const) {
      const {id} = await fixture(status, 5, terminal);
      await expect(retryNotification(app, actor, id, {reason: "operator_review"})).rejects.toMatchObject({code: "NOTIFICATION_STATE_CONFLICT"});
      expect((await app.query("SELECT status FROM notifications WHERE id=$1", [id])).rows[0].status).toBe(status);
    }
    const {id} = await fixture();
    await expect(retryNotification(app, actor, id, {reason: "personal text"})).rejects.toThrow();
    expect((await app.query("SELECT status FROM notifications WHERE id=$1", [id])).rows[0].status).toBe("failed");
  });
  it("paginates equal millisecond timestamps without missing microsecond rows and masks detail", async () => {
    const fixtures = await Promise.all([fixture(), fixture(), fixture()]);
    const times = [".000001Z", ".000002Z", ".000003Z"];
    for (let i = 0; i < fixtures.length; i++) await migrator.query("UPDATE notifications SET created_at=$2 WHERE id=$1", [fixtures[i].id, `2099-01-01T12:00:00${times[i]}`]);
    const query = {from: "2099-01-01T12:00:00Z", to: "2099-01-01T12:00:01Z", limit: 1};
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await listNotificationHistory(app, actor, {...query, ...(cursor ? {cursor} : {})});
      seen.push(...page.items.map(item => item.id)); cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(fixtures.map(f => f.id).reverse());
    const detail = await getNotificationHistory(app, actor, fixtures[0].id);
    expect(detail.payload).toEqual({startsAt: "2026-12-01T12:00:00Z"});
    expect(JSON.stringify(detail)).not.toMatch(/CLINICAL_SECRET|PRIVATE_SECRET|fixture@example.invalid|lock_token/);
    expect(detail.attempts).toHaveLength(1);
  });
});
