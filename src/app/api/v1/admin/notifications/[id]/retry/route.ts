import { db } from "@/server/db";
import { body, handle, identity, json, limited, origin, quota } from "@/server/services/api";
import { retryNotification } from "@/server/services/notification-history";

export function POST(req: Request, context: {params: Promise<{id: string}>}) {
  return handle(async () => {
    const actor = await identity("admin");
    if (actor instanceof Response) return actor;
    origin(req);
    if (!await quota(req, "notification-retry", 10, actor.id)) return limited();
    return json(await retryNotification(db(), actor, (await context.params).id, await body(req)), 202);
  });
}
