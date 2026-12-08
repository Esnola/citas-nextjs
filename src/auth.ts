import "server-only";
import NextAuth from "next-auth";
import Nodemailer from "next-auth/providers/nodemailer";
import { z } from "zod";
import { env } from "@/server/env";
import { db } from "@/server/db";
import { identityAdapter } from "@/server/identity/adapter";
import { authId, isAdminEmail, normalizeEmail } from "@/server/identity/policy";
import { sendAuthMessage } from "@/server/identity/mail";
export const { handlers, auth, signIn, signOut } = NextAuth(() => {
  const e = env();
  return {
    adapter: identityAdapter(db()),
    secret:e.AUTH_SECRET,
    trustHost:true,
    session:{strategy:"database",maxAge:30*24*60*60},
    pages:{signIn:"/acceso",verifyRequest:"/acceso/enlace",error:"/acceso/error"},
    providers:[Nodemailer({
      id:"nodemailer",name:"Correo electrónico",maxAge:24*60*60,
      from:e.SMTP_FROM || "auth@disabled.invalid",
      server:{host:e.SMTP_HOST,port:e.SMTP_PORT,secure:e.SMTP_SECURE,requireTLS:!e.SMTP_SECURE,auth:{user:e.SMTP_USER,pass:e.SMTP_PASSWORD},tls:{rejectUnauthorized:true}},
      normalizeIdentifier:normalizeEmail,
      // Even direct invocations cannot send when transport is disabled.
      async sendVerificationRequest({identifier,url}) {
        if(!e.AUTH_EMAIL_ENABLED) throw new Error("Email authentication disabled");
        await sendAuthMessage({host:e.SMTP_HOST,port:e.SMTP_PORT,secure:e.SMTP_SECURE,requireTLS:!e.SMTP_SECURE,
          auth:{user:e.SMTP_USER,pass:e.SMTP_PASSWORD},tls:{rejectUnauthorized:true}},e.SMTP_FROM,identifier,url);
      },
    })],
    events:{
      async signIn({user}) {
        // Promotion occurs only AFTER token verification set emailVerified.
        if (user.email && isAdminEmail(user.email,e.ADMIN_EMAILS)) {
          const c = await db().connect();
          try {
            await c.query("BEGIN");
            const r = await c.query(`UPDATE users SET role='admin',updated_at=now()
              WHERE id=$1 AND "emailVerified" IS NOT NULL AND email=$2 AND role<>'admin' RETURNING id`,[authId(user.id),normalizeEmail(user.email)]);
            if (r.rowCount) await c.query("INSERT INTO audit_events(action,entity,entity_id,system_actor) VALUES('role.promoted','user',$1,'verified_admin_allowlist')",[authId(user.id)]);
            await c.query("COMMIT");
          } catch(error) { await c.query("ROLLBACK"); throw error; } finally { c.release(); }
        }
      },
    },
    callbacks:{
      async signIn({email}) { return email?.verificationRequest ? e.AUTH_EMAIL_ENABLED : true; },
      async session({session,user}) {
        const r = await db().query('SELECT id,role,"emailVerified" FROM users WHERE id=$1',[authId(user.id)]);
        const row = z.object({id:z.number().int().positive(),role:z.enum(["patient","admin"]),emailVerified:z.date().nullable()}).parse(r.rows[0]);
        // DB session input also contains sessionToken/userId: never spread it.
        return {expires:session.expires,user:{
          id:authId(row.id),name:session.user.name,email:session.user.email,image:session.user.image,
          role:row.role,isEmailVerified:row.emailVerified !== null,
        }};
      },
    },
    logger:{error(){console.error("Authentication operation failed");},warn(){},debug(){}},
  };
});
