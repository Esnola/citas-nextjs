import { handlers } from "@/auth";
import { NextRequest } from "next/server";
import { env } from "@/server/env";
import { db } from "@/server/db";
import { allowedOrigin,normalizeEmail } from "@/server/identity/policy";
import { consumeMagicLinkQuota } from "@/server/identity/rate-limit";
// Behind the reverse proxy, request.url carries the server bind address; the public host is the Host header.
function requestHost(request: NextRequest){return request.headers.get("host") ?? new URL(request.url).host;}
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  if (requestHost(request) !== new URL(env().AUTH_URL).host) return new Response(null,{status:403});
  if (!/^\/api\/auth\/[a-z-]+(?:\/[a-z-]+)?$/.test(new URL(request.url).pathname)) return new Response(null,{status:400});
  return handlers.GET(request);
}
export async function POST(request: NextRequest) {
  const e = env();
  if (requestHost(request) !== new URL(e.AUTH_URL).host || !allowedOrigin(request,e.AUTH_URL)) return Response.json({error:{code:"INVALID_ORIGIN",message:"Origen no permitido."}},{status:403});
  const path = new URL(request.url).pathname;
  if (!/^\/api\/auth\/[a-z-]+(?:\/[a-z-]+)?$/.test(path)) return new Response(null,{status:400});
  if (Number(request.headers.get("content-length") ?? 0) > 4096) return new Response(null,{status:413});
  // Bound the stream even if Content-Length is absent or dishonest.
  const reader=request.body?.getReader();let length=0;const chunks:Uint8Array[]=[];
  if(reader) while(true){
    const chunk=await reader.read();if(chunk.done) break;
    length+=chunk.value.byteLength;
    if(length>4096){void reader.cancel();return new Response(null,{status:413});}
    chunks.push(chunk.value);
  }
  const raw=Buffer.concat(chunks).toString("utf8");
  if (path === "/api/auth/signin/nodemailer") {
    if (!e.AUTH_EMAIL_ENABLED) return Response.json({error:{code:"AUTH_NOT_CONFIGURED",message:"El acceso por correo aún no está disponible."}},{status:503});
    if(!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) return new Response(null,{status:415});
    const params=new URLSearchParams(raw);
    const fields=["email","csrfToken","callbackUrl","json"];
    if([...params.keys()].some(k=>!fields.includes(k) || params.getAll(k).length!==1)) return Response.json({error:{code:"VALIDATION_ERROR",message:"Solicitud no válida."}},{status:422});
    let email: string;
    try { email = normalizeEmail(params.get("email") ?? ""); }
    catch { return Response.json({error:{code:"VALIDATION_ERROR",message:"Introduce un correo válido."}},{status:422}); }
    // Untrusted deployments share a conservative IP bucket rather than trust forwarded headers.
    const ip = e.TRUST_PROXY ? request.headers.get("x-real-ip")?.slice(0,128) ?? "unknown" : "untrusted-peer";
    try {
      if (!await consumeMagicLinkQuota(db(),ip,email,e.AUTH_SECRET)) return Response.json({error:{code:"RATE_LIMITED",message:"Espera antes de solicitar otro enlace."}},{status:429,headers:{"Retry-After":"900"}});
    } catch { return Response.json({error:{code:"UNAVAILABLE",message:"Acceso temporalmente no disponible."}},{status:503}); }
  }
  // Auth.js still enforces its own double-submit CSRF token.
  return handlers.POST(new NextRequest(request.url,{method:"POST",headers:request.headers,body:raw}));
}
