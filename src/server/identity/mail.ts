import "server-only";
import { createTransport } from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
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
