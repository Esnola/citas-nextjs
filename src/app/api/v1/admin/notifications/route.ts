import { db } from "@/server/db";
import { handle, identity, json } from "@/server/services/api";
import { listNotificationHistory } from "@/server/services/notification-history";
import { fail } from "@/server/services/errors";

export const dynamic = "force-dynamic";
export function GET(req: Request) {
  return handle(async () => {
    const actor = await identity("admin");
    if (actor instanceof Response) return actor;
    const params = new URL(req.url).searchParams;
    for (const name of params.keys()) if (params.getAll(name).length !== 1) fail("VALIDATION_ERROR", 422);
    return json(await listNotificationHistory(db(), actor, Object.fromEntries(params)));
  });
}
