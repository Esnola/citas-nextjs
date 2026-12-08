import { signedBody } from "@/server/services/notification-http";
import { handle } from "@/server/services/api";
import { fail } from "@/server/services/errors";
// n8n HMAC authenticates n8n only, NOT Wawp. No safe origin guard is configured.
// Do not apply opt-in/out, cancellation, confirmation or ACK without that guard.
export function POST(req:Request){return handle(async()=>{await signedBody(req);fail("WAWP_ORIGIN_NOT_CONFIGURED",503);});}
