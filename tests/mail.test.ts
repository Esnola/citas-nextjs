import { it,expect } from "vitest";
import { createTransport } from "nodemailer";
import { authMessage } from "../src/server/identity/mail";
it("renders Spanish Auth email using Nodemailer patched API, exclusively to in-memory transport",async()=>{
 const transport=createTransport({streamTransport:true,buffer:true,newline:"unix",disableFileAccess:true,disableUrlAccess:true});
 const message=authMessage("fixture@example.invalid","auth@example.invalid","https://localhost.invalid/callback?token=fixture&email=fixture");
 const result=await transport.sendMail(message);
 const serialized=result.message.toString();
 expect(serialized).toContain("Tu enlace de acceso a Citas");
 expect(serialized).toContain("caduca en 24 horas");
 expect(message.html).toContain("&amp;email=");
 expect(serialized).not.toContain("Sign in to");
});
