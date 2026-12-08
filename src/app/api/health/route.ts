import { db } from "@/server/db";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET() {
  try {
    await db().query("SELECT 1");
    return Response.json({status:"ok"},{headers:{"Cache-Control":"no-store"}});
  } catch {
    return Response.json({status:"unavailable"},{status:503,headers:{"Cache-Control":"no-store"}});
  }
}
