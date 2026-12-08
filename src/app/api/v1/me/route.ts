import { apiIdentity } from "@/server/identity/guards";
export const dynamic = "force-dynamic";
export async function GET() {
  const result = await apiIdentity();
  if (result.error) return result.error;
  return Response.json({id:result.identity.id,role:result.identity.role},{headers:{"Cache-Control":"private, no-store"}});
}
