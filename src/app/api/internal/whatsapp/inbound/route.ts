import { handle } from "@/server/services/api";
import { fail } from "@/server/services/errors";
export const runtime="nodejs";
// Retired bridge: Wawp must call the secret-authenticated direct endpoint.
export function POST(){return handle(async()=>{fail("N8N_WHATSAPP_DISPATCH_DISABLED",410);});}
