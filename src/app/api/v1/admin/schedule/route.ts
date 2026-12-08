import { db } from "@/server/db";
import { configure } from "@/server/services/scheduling";
import { fail } from "@/server/services/errors";
import { handle,json,identity,origin,body } from "@/server/services/api";
export function PATCH(req:Request){return handle(async()=>{origin(req);const actor=await identity("admin");if(actor instanceof Response)return actor;const match=req.headers.get("if-match");if(!match)fail("PRECONDITION_REQUIRED",428);if(!/^"\d+"$/.test(match))fail("VALIDATION_ERROR",422);return json(await configure(db(),actor,await body(req),Number(match.slice(1,-1))));});}
