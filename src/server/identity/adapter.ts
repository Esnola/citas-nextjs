import "server-only";
import PostgresAdapter from "@auth/pg-adapter";
import type { Adapter, AdapterUser } from "next-auth/adapters";
import type { Pool } from "pg";
import { authId, normalizeEmail } from "./policy";
const userId = (u: AdapterUser): AdapterUser => ({...u,id:authId(u.id)});
// pg-adapter returns numeric serial IDs at runtime despite its TS declaration.
export function identityAdapter(pool: Pool): Adapter {
  const a = PostgresAdapter(pool);
  return {
    ...a,
    async createUser(u) { return userId(await a.createUser!({...u,email:normalizeEmail(u.email)})); },
    async updateUser(u) { return userId(await a.updateUser!({...u,id:authId(u.id),...(u.email ? {email:normalizeEmail(u.email)} : {})})); },
    async getUser(id) { const u = await a.getUser!(authId(id)); return u ? userId(u) : null; },
    async getUserByEmail(email) { const u = await a.getUserByEmail!(normalizeEmail(email)); return u ? userId(u) : null; },
    async getUserByAccount(account) { const u = await a.getUserByAccount!(account); return u ? userId(u) : null; },
    async getSessionAndUser(token) {
      const r = await a.getSessionAndUser!(token);
      return r ? {session:{...r.session,userId:authId(r.session.userId)},user:userId(r.user)} : null;
    },
    async createSession(s) { const r = await a.createSession!({...s,userId:authId(s.userId)}); return {...r,userId:authId(r.userId)}; },
    // Upstream UPDATE has no RETURNING; provide the documented Adapter result.
    async updateSession(s) {
      const r = await pool.query('UPDATE sessions SET expires=COALESCE($2,expires) WHERE "sessionToken"=$1 RETURNING "sessionToken","userId",expires',[s.sessionToken,s.expires]);
      return r.rows[0] ? {...r.rows[0],userId:authId(r.rows[0].userId)} : null;
    },
  };
}
