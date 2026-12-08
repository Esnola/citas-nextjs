import { apiIdentity } from "@/server/identity/guards";
export const dynamic = "force-dynamic";
export async function GET() {
  const result = await apiIdentity("admin");
  if (result.error) return result.error;
  return Response.json({phase:1,bookingEnabled:false},{headers:{"Cache-Control":"private, no-store"}});
}
