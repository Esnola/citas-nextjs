import { db } from "@/server/db";
import { handle, identity, json } from "@/server/services/api";
import { getNotificationHistory } from "@/server/services/notification-history";

export const dynamic = "force-dynamic";
export function GET(_req: Request, context: {params: Promise<{id: string}>}) {
  return handle(async () => {
    const actor = await identity("admin");
    if (actor instanceof Response) return actor;
    return json(await getNotificationHistory(db(), actor, (await context.params).id));
  });
}
