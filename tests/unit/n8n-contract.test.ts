import { describe, expect, it } from "vitest";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

// Execute the exact implementation embedded into the exports, without n8n or network.
type Json = Record<string, unknown>;
interface Protocol {
  canonical: (ts: string, event: string, method: string, path: string, raw: Buffer) => string;
  sign: (raw: Buffer | string, event: string, path: string, secret: string, now?: number) => Record<string, string>;
  verify: (raw: Buffer, headers: Record<string, unknown>, path: string, secret: string, now?: number) => Json;
  dispatch: (body: Json, now?: number) => Json;
  authorize: (body: Json, secret: string, now?: number) => { raw: string; path: string; headers: Record<string, string> };
  classify: (provider: string, response: Json, recipient: string) => Json;
  result: (body: Json, provider: string, response: Json, secret: string, now?: number) => { raw: string; path: string; headers: Record<string, string> };
}
const root = path.resolve("automation/n8n");
const source = readFileSync(path.join(root, "protocol.js.txt"), "utf8");
const p = new Function("crypto", `${source}; return protocol(crypto);`)(crypto) as Protocol;
const now = 1796760000000;
const secret = "fixture-only-not-a-real-secret-32-bytes";
const route = "/webhook/citas-dispatch";
const body = {
  eventId: "dispatch-1", notificationId: "notification-1", attemptId: "attempt-1",
  attemptNo: 1, lockToken: "lock-token-1", dedupeKey: "intent-1", kind: "reminder",
  expiresAt: new Date(now + 60000).toISOString(), channel: "email", recipient: "patient@example.invalid",
  template: "reminder", variables: { clinicName: "Clínica", clinicAddress: "Dirección de prueba", timeLabel: "09:00", timezone: "Europe/Madrid", eventKind: "reminder" },
};
const raw = Buffer.from(JSON.stringify(body));
const signed = p.sign(raw, body.eventId, route, secret, now);

describe("n8n HMAC raw-byte contract", () => {
  it("uses the exact normative v1 canonical string and independent crypto vector", () => {
    const expected = ["v1", String(now / 1000), body.eventId, "POST", route,
      crypto.createHash("sha256").update(raw).digest("hex")].join("\n");
    expect(p.canonical(String(now / 1000), body.eventId, "POST", route, raw)).toBe(expected);
    expect(signed["X-Citas-Key-Id"]).toBe("primary");
    expect(signed["X-Citas-Signature"]).toBe(`sha256=${crypto.createHmac("sha256", secret).update(expected).digest("hex")}`);
    expect(p.verify(raw, signed, route, secret, now)).toEqual(body);
  });
  it("rejects mutation, wrong direction secret, route, event ID, key ID and old timestamps", () => {
    expect(() => p.verify(Buffer.concat([raw, Buffer.from(" ")]), signed, route, secret, now)).toThrow("INVALID_HMAC");
    expect(() => p.verify(raw, signed, route, secret + "other", now)).toThrow("INVALID_HMAC");
    expect(() => p.verify(raw, signed, "/webhook/other", secret, now)).toThrow("INVALID_HMAC");
    expect(() => p.verify(raw, { ...signed, "X-Citas-Event-Id": "other" }, route, secret, now)).toThrow();
    expect(() => p.verify(raw, { ...signed, "X-Citas-Key-Id": "other" }, route, secret, now)).toThrow();
    expect(() => p.verify(raw, signed, route, secret, now + 301000)).toThrow();
    expect(() => p.verify(raw, signed, route, secret, now - 301000)).toThrow();
  });
  it("bounds input and disallows query/method ambiguity, malformed signatures and missing secrets", () => {
    expect(() => p.verify(Buffer.alloc(32769), signed, route, secret, now)).toThrow();
    expect(() => p.sign(raw, body.eventId, route + "?x=1", secret, now)).toThrow();
    expect(() => p.canonical(String(now / 1000), body.eventId, "GET", route, raw)).toThrow();
    expect(() => p.sign(raw, body.eventId, route, "", now)).toThrow();
    expect(() => p.verify(raw, { ...signed, "X-Citas-Signature": "sha256=xx" }, route, secret, now)).toThrow();
    expect(() => p.verify(raw, p.sign(raw, "different", route, secret, now), route, secret, now)).toThrow("EVENT_ID_MISMATCH");
  });
  it("allows the timestamp window boundary and signs callbacks anew with stable bytes/event identity", () => {
    expect(p.verify(raw, signed, route, secret, now + 300000)).toEqual(body);
    const d = p.dispatch(body, now);
    const a = p.result(d, "smtp", { error: "timeout" }, secret, now);
    const b = p.result(d, "smtp", { error: "timeout" }, secret, now + 360000);
    expect(a.raw).toBe(b.raw);
    expect(a.headers["X-Citas-Event-Id"]).toBe(b.headers["X-Citas-Event-Id"]);
    expect(a.headers["X-Citas-Signature"]).not.toBe(b.headers["X-Citas-Signature"]);
    expect(p.verify(Buffer.from(b.raw), b.headers, b.path, secret, now + 360000).outcome).toBe("unknown");
  });
});

describe("n8n transport contract", () => {
  it("keeps required identifiers in authorize and result, with correct providers", () => {
    const d = p.dispatch(body, now);
    for (const req of [p.authorize(d, secret, now), p.result(d, "smtp", {}, secret, now)]) {
      const b = p.verify(Buffer.from(req.raw), req.headers, req.path, secret, now);
      expect(b.attemptId).toBe(body.attemptId);
      expect(b.attemptNo).toBe(body.attemptNo);
      expect(b.lockToken).toBe(body.lockToken);
      expect(b.eventId).toBe(req.headers["X-Citas-Event-Id"]);
    }
    expect(JSON.parse(p.result(d, "smtp", {}, secret, now).raw).provider).toBe("smtp");
    expect(JSON.parse(p.result(d, "wawp", {}, secret, now).raw).provider).toBe("wawp");
  });
  it.each([400, 401, 429, 500, 502, 503])("does not infer no-effect/retry from Wawp HTTP %i", (statusCode) => {
    expect(p.classify("wawp", { statusCode, body: { message_id: "not-a-verified-fixture" } }, body.recipient))
      .toEqual({ outcome: "unknown", errorCode: "wawp_unverified_response" });
  });
  it("does not accept undocumented Wawp schemas or SMTP acceptance after an error", () => {
    expect(p.classify("wawp", { statusCode: 200, body: { id: "x", success: true } }, body.recipient).outcome).toBe("unknown");
    expect(p.classify("smtp", { error: "timeout" }, body.recipient).outcome).toBe("unknown");
    expect(p.classify("smtp", { accepted: [], rejected: [body.recipient], messageId: "m" }, body.recipient).outcome).toBe("unknown");
    expect(p.classify("smtp", { accepted: [body.recipient], rejected: [], messageId: "m" }, body.recipient))
      .toEqual({ outcome: "accepted", externalMessageId: "m" });
    for (const messageId of ["x".repeat(257), "id with spaces", "id\ninjection", ""]) {
      expect(p.classify("smtp", { accepted: [body.recipient], rejected: [], messageId }, body.recipient))
        .toEqual({ outcome: "unknown", errorCode: "smtp_ambiguous_result" });
    }
  });
  it("records documented Wawp 200 Message identity as accepted, never delivered", () => {
    const recipient = "+34600000000", chatId = "34600000000@c.us";
    const messageId = { fromMe: true, remote: chatId, id: "MSG_ID_123456",
      _serialized: "true_" + chatId + "_MSG_ID_123456" };
    const response = { statusCode: 200, body: { id: messageId, to: chatId, ack: 0 } };
    expect(p.classify("wawp", response, recipient))
      .toEqual({ outcome: "accepted", externalMessageId: messageId._serialized });
    for (const ack of [1, 2, 3])
      expect(p.classify("wawp", { ...response, body: { ...response.body, ack } }, recipient).outcome).toBe("accepted");
    for (const invalid of [
      { ...response, error: "timeout" },
      { ...response, statusCode: 500 },
      { ...response, body: { ...response.body, error: "rejected" } },
      { ...response, body: { ...response.body, to: "other@c.us" } },
      { ...response, body: { ...response.body, id: { ...messageId, fromMe: false } } },
      { ...response, body: { ...response.body, id: { ...messageId, remote: "other@c.us" } } },
      { ...response, body: { ...response.body, id: { ...messageId, _serialized: "wrong" } } },
      { ...response, body: { ...response.body, id: { ...messageId, id: "bad id" } } },
      { ...response, body: { ...response.body, id: { ...messageId, _serialized: "x".repeat(257) } } },
    ]) expect(p.classify("wawp", invalid, recipient))
      .toEqual({ outcome: "unknown", errorCode: "wawp_unverified_response" });
  });
  it("rejects clinical variables, unknown templates, header injection, invalid/expired attempts", () => {
    expect(() => p.dispatch({ ...body, variables: { admin_notes: "private" } }, now)).toThrow();
    expect(() => p.dispatch({ ...body, variables: { clinicName: "a\r\nBcc:evil" } }, now)).toThrow();
    expect(() => p.dispatch({ ...body, template: "arbitrary" }, now)).toThrow();
    expect(() => p.dispatch({ ...body, attemptNo: 0 }, now)).toThrow();
    expect(() => p.dispatch(body, now + 60000)).toThrow();
    expect(() => p.dispatch({ ...body, channel: "push" }, now)).toThrow();
    expect(() => p.dispatch({ ...body, recipient: "x@example.invalid\r\nBcc:evil" }, now)).toThrow();
    expect(() => p.dispatch({ ...body, recipient: "one,two@example.invalid" }, now)).toThrow();
    expect(() => p.dispatch({ ...body, recipient: "name <one@example.invalid>" }, now)).toThrow();
    expect(p.dispatch(body, now).message).toContain("Europe/Madrid");
  });
  it("renders clinic_notice action using only a closed enum; digest uses count not free text", () => {
    const clinic = { ...body, kind: "clinic_notice", template: "clinic_notice",
      variables: { ...body.variables, eventKind: "clinic_notice", eventAction: "cancelled" } };
    expect(p.dispatch(clinic, now).message).toContain("Una cita ha sido cancelada.");
    expect(() => p.dispatch({ ...clinic, variables: { ...clinic.variables, eventAction: "private reason" } }, now)).toThrow();
    const digest = { ...body, kind: "daily_digest", template: "daily_digest",
      variables: { ...body.variables, eventKind: "daily_digest", count: 3 } };
    expect(p.dispatch(digest, now).message).toContain("Citas: 3");
    expect(() => p.dispatch({ ...body, variables: { ...body.variables, count: 3 } }, now)).toThrow();
  });
});

interface Workflow {
  id: string; active: boolean; settings: Record<string, unknown>;
  nodes: Array<{ name: string; type: string; retryOnFail?: boolean; credentials?: Json; parameters: Record<string, unknown> }>;
  connections: Record<string, { main: Array<Array<{ node: string }>> }>;
}
const exports = ["citas-dispatch", "citas-inbound", "citas-daily-digest", "citas-alerts"].map(name =>
  JSON.parse(readFileSync(path.join(root, name + ".json"), "utf8")) as Workflow);

// Local interpreter executes exported Code nodes and IF expressions. All HTTP/SMTP
// effects are fakes; no socket, credential or production n8n instance is involved.
async function runDispatch(decisions: string[], smtpResponse: Json, tamper = false, channel = "email", smtpVerified = "true", smtpFrom = "clinic@example.invalid") {
  const w = exports[0], snapshots: Record<string, Json> = {};
  const counters = { authorize: 0, smtp: 0, wawp: 0, callbacks: [] as Json[] };
  const env = {
    CITAS_NEXT_TO_N8N_HMAC_SECRET: secret, CITAS_N8N_TO_NEXT_HMAC_SECRET: secret + "-opposite",
    CITAS_INTERNAL_BASE_URL: "https://next.example.invalid", CITAS_SMTP_FROM: smtpFrom,
    CITAS_SMTP_15S_VERIFIED: smtpVerified,
  };
  const lookup = (name: string) => ({ first: () => ({ json: snapshots[name] }) });
  for (const decision of decisions) {
    const payload = { ...body, channel, recipient: channel === "email" ? body.recipient : "+34600000000",
      expiresAt: new Date(Date.now() + 60000).toISOString() };
    const raw = JSON.stringify(payload);
    let input: Json = { body: raw + (tamper ? " " : ""), headers: p.sign(raw, payload.eventId, route, secret) };
    let current = "Prepare dispatch";
    for (let hops = 0; current && hops < 30; hops++) {
      const n = w.nodes.find(n => n.name === current)!;
      let branch = 0;
      if (n.type === "n8n-nodes-base.code") {
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
        const run = new AsyncFunction("$input", "$", "$env", "require", String(n.parameters.jsCode));
        const out = await run({ first: () => ({ json: input }) }, lookup, env, () => crypto);
        input = out[0].json;
      } else if (n.type === "n8n-nodes-base.if") {
        const conditions = n.parameters.conditions as { conditions: Array<{ leftValue: string }> };
        const expression = conditions.conditions[0].leftValue.slice(3, -2);
        branch = new Function("$json", "$", `return (${expression})`)(input, lookup) ? 0 : 1;
      } else if (current === "Authorize") {
        counters.authorize++;
        expect(p.verify(Buffer.from(String(input.raw)), input.headers as Record<string, string>,
          String(input.path), env.CITAS_N8N_TO_NEXT_HMAC_SECRET).attemptId).toBe(body.attemptId);
        input = decision === "lost" ? { error: "timeout" } : { statusCode: 200, body: { decision } };
      } else if (current === "Email native") {
        counters.smtp++;
        input = smtpResponse;
      } else if (current === "Wawp one call") {
        counters.wawp++;
        input = { statusCode: 500 };
      } else if (current === "Result callback") {
        counters.callbacks.push(p.verify(Buffer.from(String(input.raw)), input.headers as Record<string, string>,
          String(input.path), env.CITAS_N8N_TO_NEXT_HMAC_SECRET));
      }
      snapshots[current] = input;
      current = w.connections[current]?.main[branch]?.[0]?.node || "";
    }
  }
  return counters;
}

describe("exported dispatch execution with local fakes", () => {
  it("sends once; duplicate authorization skip never reaches the native provider", async () => {
    const c = await runDispatch(["send", "skip"], { accepted: [body.recipient], rejected: [], messageId: "smtp-1" });
    expect(c.authorize).toBe(2);
    expect(c.smtp).toBe(1);
    expect(c.wawp).toBe(0);
    expect(c.callbacks).toHaveLength(1);
    expect(c.callbacks[0]).toMatchObject({ outcome: "accepted", provider: "smtp" });
  });
  it("wait or lost authorize response never sends, and ambiguous SMTP reports UNKNOWN", async () => {
    const c = await runDispatch(["wait", "lost", "send"], { error: "ETIMEDOUT" });
    expect(c.smtp).toBe(1);
    expect(c.callbacks[0]).toMatchObject({ outcome: "unknown", errorCode: "smtp_ambiguous_result" });
  });
  it("rejects tampered dispatch and keeps the email-only SMTP gates closed", async () => {
    await expect(runDispatch(["send"], {}, true)).rejects.toThrow("INVALID_HMAC");
    await expect(runDispatch(["send"], {}, false, "email", "false")).rejects.toThrow("SMTP_15S_GATE_CLOSED");
    await expect(runDispatch(["send"], {}, false, "email", "true", "")).rejects.toThrow("SMTP_FROM_REQUIRED");
  });
  it("allows WhatsApp authorization without SMTP evidence or a sender, but still obeys skip/wait", async () => {
    const c = await runDispatch(["send", "skip", "wait", "lost"], {}, false, "whatsapp", "false", "");
    expect(c.authorize).toBe(4);
    expect(c.wawp).toBe(1);
    expect(c.smtp).toBe(0);
    expect(c.callbacks).toHaveLength(1);
    expect(c.callbacks[0]).toMatchObject({ outcome: "unknown", provider: "wawp" });
  });
});

describe("importable n8n graphs and fail-closed defaults", () => {
  it("has four inactive graphs with linked alerts and restricted execution storage", () => {
    expect(exports).toHaveLength(4);
    for (const w of exports) {
      expect(w.active).toBe(false);
      expect(w.settings.errorWorkflow).toBe("citas-phase3-alerts");
      expect(w.settings.saveDataSuccessExecution).toBe("none");
      expect(w.settings.saveDataErrorExecution).toBe("none");
      for (const n of w.nodes.filter(n => n.type === "n8n-nodes-base.code"))
        expect(String(n.parameters.jsCode).startsWith(source)).toBe(true);
      for (const edges of Object.values(w.connections))
        for (const branch of edges.main)
          for (const edge of branch) expect(w.nodes.some(n => n.name === edge.node)).toBe(true);
    }
  });
  it("never retries authorize/provider; only callback HTTP nodes retry", () => {
    const w = exports[0];
    for (const name of ["Authorize", "Email native", "Wawp one call"])
      expect(w.nodes.find(n => n.name === name)?.retryOnFail).toBe(false);
    for (const w of exports)
      for (const n of w.nodes.filter(n => n.retryOnFail))
        expect(n.name).toMatch(/callback$/);
    expect(w.connections["Authorize"].main[0][0].node).toBe("Send permitted");
    expect(w.connections["Send permitted"].main[1][0].node).toBe("Respond");
    expect(w.connections["Email channel"].main[0][0].node).toBe("Email native");
    expect(w.nodes.find(n => n.name === "Dispatch webhook")?.parameters.options).toEqual({ rawBody: true });
  });
  it("contains native email and credentials-only Wawp without live credential values", () => {
    const w = exports[0];
    expect(w.nodes.find(n => n.name === "Email native")).toMatchObject({ type: "n8n-nodes-base.emailSend", disabled: true });
    expect(w.nodes.find(n => n.name === "Wawp one call")?.credentials).toHaveProperty("httpCustomAuth");
    const text = JSON.stringify(exports);
    expect(text).not.toContain("$env.WAWP");
    expect(text).not.toContain("access_token=");
    expect(text).toContain("respect_opt_out:true");
    expect(text).not.toContain("WAWP_PRODUCTION_GATE_CLOSED");
    const wawp = w.nodes.find(n => n.name === "Wawp one call")!;
    expect(wawp.parameters).toMatchObject({ contentType: "json", specifyBody: "json" });
    expect(wawp.parameters).not.toHaveProperty("body");
    expect(wawp.parameters).not.toHaveProperty("rawContentType");
    const expression = String(wawp.parameters.jsonBody).slice(3, -2);
    for (const kind of ["confirmation", "cancellation", "reschedule", "reminder", "clinic_notice", "daily_digest", "system_alert"]) {
      const lookup = () => ({ first: () => ({ json: { d: { kind, recipient: "+34600000000", message: "fixture" } } }) });
      const payload = new Function("$", `return (${expression})`)(lookup);
      expect(payload.message_type).toBe(["confirmation", "cancellation", "reschedule"].includes(kind) ? "transactional" : "notification");
      expect(payload.respect_opt_out).toBe(true);
    }
  });
  it("closes inbound even if attacker supplies n8n HMAC and prevents alert recursion", () => {
    const guard = exports[1].nodes.find(n => n.name === "Origin guard CLOSED");
    expect(guard?.parameters.jsCode).toContain("throw new Error('WAWP_ORIGIN_GUARD_NOT_CONFIGURED')");
    expect(exports[1].nodes.some(n => n.type === "n8n-nodes-base.httpRequest")).toBe(false);
    expect(exports[3].nodes.find(n => n.name === "Prepare minimal incident")?.parameters.jsCode)
      .toContain("if (wid === 'citas-phase3-alerts') return []");
    expect(exports[2].nodes.some(n => n.type === "n8n-nodes-base.emailSend")).toBe(false);
  });
});
