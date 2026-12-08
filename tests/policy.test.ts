import { describe,it,expect } from "vitest";
import { normalizeEmail,authId,isAdminEmail,allowedOrigin } from "../src/server/identity/policy";
import { envSchema } from "../src/server/env-schema";
const base={DATABASE_URL:"postgresql://citas_app:unused@127.0.0.1/citas",DATABASE_TLS_MODE:"disable",AUTH_SECRET:"x".repeat(32),AUTH_URL:"http://localhost:3000"};
describe("identity policy",()=>{
 it("normalizes email and IDs without accepting privilege payloads",()=>{
  expect(normalizeEmail(" USER@EXAMPLE.INVALID ")).toBe("user@example.invalid");
  expect(authId(12)).toBe("12");
  for(const id of ["0","-1","1.2","1 OR 1=1",2147483648,undefined]) expect(()=>authId(id)).toThrow();
  expect(isAdminEmail("user@example.invalid","other@example.invalid, USER@EXAMPLE.INVALID ")).toBe(true);
  expect(isAdminEmail("user@example.invalid","")).toBe(false);
 });
 it("rejects absent or foreign origins",()=>{
  expect(allowedOrigin(new Request("http://localhost:3000",{headers:{origin:"http://localhost:3000"}}),base.AUTH_URL)).toBe(true);
  expect(allowedOrigin(new Request("http://localhost:3000"),base.AUTH_URL)).toBe(false);
  expect(allowedOrigin(new Request("http://localhost:3000",{headers:{origin:"https://evil.invalid"}}),base.AUTH_URL)).toBe(false);
 });
});
describe("server configuration",()=>{
 it("validates pool limits, remote TLS and production HTTPS",()=>{
  expect(envSchema.safeParse(base).success).toBe(true);
  expect(envSchema.safeParse({...base,DATABASE_POOL_MAX:9}).success).toBe(false);
  expect(envSchema.safeParse({...base,DATABASE_POOL_MAX:21}).success).toBe(false);
  expect(envSchema.safeParse({...base,DATABASE_URL:"postgresql://citas_app:unused@remote.invalid/citas"}).success).toBe(false);
  expect(envSchema.safeParse({...base,DATABASE_URL:"postgresql://citas_app:unused@remote.invalid/citas",DATABASE_TLS_MODE:"verify-full",DATABASE_CA:"test CA"}).success).toBe(true);
  expect(envSchema.safeParse({...base,DATABASE_URL:base.DATABASE_URL+"?sslmode=no-verify"}).success).toBe(false);
  expect(envSchema.safeParse({...base,NODE_ENV:"production"}).success).toBe(false);
 });
 it("disabled SMTP is valid; enabled SMTP requires complete configuration",()=>{
  expect(envSchema.safeParse({...base,AUTH_EMAIL_ENABLED:"true"}).success).toBe(false);
  expect(envSchema.safeParse({...base,AUTH_SECRET:""}).success).toBe(false);
  expect(envSchema.safeParse({...base,ADMIN_EMAILS:"invalid"}).success).toBe(false);
 });
});
