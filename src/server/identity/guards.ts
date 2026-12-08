import "server-only";
import { auth } from "@/auth";
import { db } from "@/server/db";
import { authId } from "./policy";
import { z } from "zod";
import { redirect } from "next/navigation";
import { errorResponse } from "@/server/http";
export async function currentIdentity() {
  const session = await auth();
  if (!session?.user?.id) return null;
  // Do not authorize from the cookie or session callback's stale role.
  const r = await db().query('SELECT id,role FROM users WHERE id=$1 AND "emailVerified" IS NOT NULL AND active',[authId(session.user.id)]);
  if (!r.rows[0]) return null;
  const row = z.object({id:z.number().int().positive(),role:z.enum(["patient","admin"])}).parse(r.rows[0]);
  return {id:authId(row.id),role:row.role};
}
export async function requirePatient() {
  const identity = await currentIdentity();
  if (!identity) redirect("/acceso");
  return identity;
}
export async function requireAdmin() {
  const identity = await requirePatient();
  if (identity.role !== "admin") redirect("/sin-permiso");
  return identity;
}
export async function apiIdentity(role?: "admin") {
  const identity = await currentIdentity();
  if (!identity) return {error:errorResponse("UNAUTHENTICATED","Inicia sesión.",401)};
  if (role && identity.role !== role) return {error:errorResponse("FORBIDDEN","No tienes permiso.",403)};
  return {identity};
}
