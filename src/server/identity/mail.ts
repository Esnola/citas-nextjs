import "server-only";
import { createTransport } from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import { isLocalDevSmtp, isInsecureLocalSmtp } from "@/server/env-schema";
type SmtpEnv={NODE_ENV:string;SMTP_HOST:string;SMTP_PORT:number;SMTP_SECURE:boolean;SMTP_ALLOW_INSECURE_LOCAL:boolean;SMTP_USER:string;SMTP_PASSWORD:string};
// Development catcher, or explicit 127.0.0.1/localhost-only opt-in: plain SMTP, auth optional.
// Any other host keeps mandatory TLS with certificate verification.
export function authSmtpOptions(e:SmtpEnv):SMTPTransport.Options{
  if(!e.SMTP_SECURE && (isLocalDevSmtp(e.SMTP_HOST,e.NODE_ENV) || isInsecureLocalSmtp(e.SMTP_HOST,e.SMTP_ALLOW_INSECURE_LOCAL))) return {host:e.SMTP_HOST,port:e.SMTP_PORT,secure:false,ignoreTLS:true,
    ...(e.SMTP_USER?{auth:{user:e.SMTP_USER,pass:e.SMTP_PASSWORD}}:{})};
  return {host:e.SMTP_HOST,port:e.SMTP_PORT,secure:e.SMTP_SECURE,requireTLS:!e.SMTP_SECURE,
    auth:{user:e.SMTP_USER,pass:e.SMTP_PASSWORD},tls:{rejectUnauthorized:true}};
}
function escapeHtml(value:string){return value.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));}
export function authMessage(to:string,from:string,url:string){
  const link=escapeHtml(url);
  return {
    to,from,subject:"Tu enlace de acceso a Citas",
    text:`Accede a Citas:\n${url}\n\nEste enlace es de un solo uso y caduca en 24 horas. Si no lo has solicitado, ignora este correo.`,
    html:`<html lang="es"><body><h1>Accede a Citas</h1><p><a href="${link}">Acceder de forma segura</a></p><p>Este enlace es de un solo uso y caduca en 24 horas.</p><p>Si no lo has solicitado, ignora este correo.</p></body></html>`,
  };
}
export async function sendAuthMessage(server:SMTPTransport.Options,from:string,to:string,url:string){
  const transport=createTransport({...server,disableFileAccess:true,disableUrlAccess:true});
  const result=await transport.sendMail(authMessage(to,from,url));
  if(result.rejected.length || result.pending?.length) throw new Error("Authentication email not accepted");
}
