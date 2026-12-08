import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  identity: vi.fn(), list: vi.fn(), detail: vi.fn(), retry: vi.fn(), quota: vi.fn(),
}));
vi.mock("@/server/services/api", async importOriginal => ({
  ...await importOriginal<typeof import("@/server/services/api")>(), identity: mocks.identity, quota: mocks.quota,
}));
vi.mock("@/server/env", () => ({env: () => ({AUTH_URL: "http://localhost:3000"})}));
vi.mock("@/server/identity/guards", () => ({apiIdentity: vi.fn()}));
vi.mock("@/server/db", () => ({db: () => ({})}));
vi.mock("@/server/services/notification-history", () => ({
  listNotificationHistory: mocks.list, getNotificationHistory: mocks.detail, retryNotification: mocks.retry,
}));
import { GET as list } from "@/app/api/v1/admin/notifications/route";
import { GET as detail } from "@/app/api/v1/admin/notifications/[id]/route";
import { POST as retry } from "@/app/api/v1/admin/notifications/[id]/retry/route";
const id = "11111111-1111-4111-8111-111111111111", context = {params: Promise.resolve({id})};
const url = "http://localhost:3000/api/v1/admin/notifications";
function post(origin = "http://localhost:3000", value: unknown = {reason: "operator_review"}) {
  return new Request(`${url}/${id}/retry`, {method: "POST", headers: {origin, "content-type": "application/json"}, body: JSON.stringify(value)});
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.identity.mockResolvedValue({id: 12, role: "admin"});
  mocks.quota.mockResolvedValue(true); mocks.list.mockResolvedValue({items: [], nextCursor: null});
  mocks.detail.mockResolvedValue({id}); mocks.retry.mockResolvedValue({id, status: "pending"});
});
describe("admin notifications HTTP interface", () => {
  for (const status of [401, 403]) it(`guards all handlers with server admin authorization (${status})`, async () => {
    mocks.identity.mockImplementation(async () => Response.json({error: {code: status === 401 ? "UNAUTHENTICATED" : "FORBIDDEN"}}, {status}));
    expect((await list(new Request(url))).status).toBe(status);
    expect((await detail(new Request(url), context)).status).toBe(status);
    expect((await retry(post(), context)).status).toBe(status);
    expect(mocks.identity.mock.calls).toEqual([["admin"], ["admin"], ["admin"]]);
    expect(mocks.list).not.toHaveBeenCalled(); expect(mocks.detail).not.toHaveBeenCalled(); expect(mocks.retry).not.toHaveBeenCalled();
  });
  it("does not cache authorized history responses and forwards filters", async () => {
    const response = await list(new Request(`${url}?status=failed&limit=1`));
    expect(response.status).toBe(200); expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(mocks.list).toHaveBeenCalledWith({}, {id: 12, role: "admin"}, {status: "failed", limit: "1"});
  });
  it("rejects ambiguous repeated query parameters", async () => {
    expect((await list(new Request(`${url}?status=failed&status=accepted`))).status).toBe(422);
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it("rejects cross-origin POST before quota or retry", async () => {
    expect((await retry(post("https://evil.invalid"), context)).status).toBe(403);
    expect(mocks.retry).not.toHaveBeenCalled(); expect(mocks.quota).not.toHaveBeenCalled();
  });
  it("limits retries and returns Retry-After", async () => {
    mocks.quota.mockResolvedValue(false);
    const response = await retry(post(), context);
    expect(response.status).toBe(429); expect(response.headers.get("Retry-After")).toBe("60");
    expect(mocks.retry).not.toHaveBeenCalled();
  });
  it("returns accepted-for-queue, not delivered, and forwards explicit acknowledgement", async () => {
    const response = await retry(post(undefined, {reason: "provider_recovered", acknowledgeDuplicateRisk: true}), context);
    expect(response.status).toBe(202); expect(await response.json()).toEqual({id, status: "pending"});
    expect(mocks.retry).toHaveBeenCalledWith({}, {id: 12, role: "admin"}, id, {reason: "provider_recovered", acknowledgeDuplicateRisk: true});
  });
  it("rejects oversized body without invoking retry", async () => {
    expect((await retry(post(undefined, {reason: "x".repeat(9000)}), context)).status).toBe(413);
    expect(mocks.retry).not.toHaveBeenCalled();
  });
});
