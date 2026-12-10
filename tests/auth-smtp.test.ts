import { describe,it,expect } from "vitest";
import { authSmtpOptions } from "../src/server/identity/mail";
import { envSchema } from "../src/server/env-schema";
const smtp={NODE_ENV:"production",SMTP_HOST:"127.0.0.1",SMTP_PORT:1025,SMTP_SECURE:false,SMTP_ALLOW_INSECURE_LOCAL:false,SMTP_USER:"",SMTP_PASSWORD:""};
const base={DATABASE_URL:"postgresql://citas_app:unused@127.0.0.1/citas",DATABASE_TLS_MODE:"disable",AUTH_SECRET:"x".repeat(32),AUTH_URL:"https://clinic.example.invalid",AUTH_EMAIL_ENABLED:"true",SMTP_FROM:"citas@example.invalid"};
describe("explicit local SMTP catcher",()=>{
 it("keeps TLS mandatory in production by default",()=>{
  expect(authSmtpOptions(smtp)).toMatchObject({requireTLS:true,tls:{rejectUnauthorized:true}});
  expect(envSchema.parse({...base,...smtp,SMTP_SECURE:"false",SMTP_USER:"fixture",SMTP_PASSWORD:"fixture-only",SMTP_ALLOW_INSECURE_LOCAL:undefined}).SMTP_ALLOW_INSECURE_LOCAL).toBe(false);
 });
 it("requires credentials without the opt-in",()=>{
  const result=envSchema.safeParse({...base,...smtp,SMTP_SECURE:"false",SMTP_ALLOW_INSECURE_LOCAL:"false"});
  expect(result.success).toBe(false);
  if(!result.success) expect(result.error.issues.map(i=>i.path[0]).sort()).toEqual(["SMTP_PASSWORD","SMTP_USER"]);
 });
 it("permits only explicit IPv4 loopback or localhost opt-in without credentials",()=>{
  for(const SMTP_HOST of ["127.0.0.1","localhost"]){
   const e={...smtp,SMTP_HOST,SMTP_ALLOW_INSECURE_LOCAL:true};
   expect(authSmtpOptions(e)).toEqual({host:SMTP_HOST,port:1025,secure:false,ignoreTLS:true});
   expect(envSchema.safeParse({...base,...e,SMTP_SECURE:"false",SMTP_ALLOW_INSECURE_LOCAL:"true"}).success).toBe(true);
  }
 });
 it("rejects opt-in on remote, lookalike, wildcard and IPv6 hosts even when auth is disabled",()=>{
  for(const SMTP_HOST of ["smtp.example.invalid","localhost.example.invalid","127.0.0.2","127.1","0.0.0.0","::1","[::1]"]){
   const e={...smtp,SMTP_HOST,SMTP_ALLOW_INSECURE_LOCAL:true};
   expect(authSmtpOptions(e)).toMatchObject({requireTLS:true,tls:{rejectUnauthorized:true}});
   for(const AUTH_EMAIL_ENABLED of ["true","false"]) expect(envSchema.safeParse({...base,...e,AUTH_EMAIL_ENABLED,SMTP_SECURE:"false",SMTP_ALLOW_INSECURE_LOCAL:"true"}).success).toBe(false);
  }
 });
 it("rejects implicit TLS combined with the plain-local opt-in and invalid flags",()=>{
  expect(authSmtpOptions({...smtp,SMTP_SECURE:true,SMTP_ALLOW_INSECURE_LOCAL:true})).toMatchObject({secure:true,requireTLS:false,tls:{rejectUnauthorized:true}});
  expect(envSchema.safeParse({...base,...smtp,SMTP_SECURE:"true",SMTP_ALLOW_INSECURE_LOCAL:"true"}).success).toBe(false);
  expect(envSchema.safeParse({...base,...smtp,SMTP_SECURE:"false",SMTP_ALLOW_INSECURE_LOCAL:"yes"}).success).toBe(false);
 });
 it("preserves implicit TLS and local development defaults",()=>{
  expect(authSmtpOptions({...smtp,SMTP_HOST:"smtp.example.invalid",SMTP_SECURE:true})).toMatchObject({secure:true,requireTLS:false,tls:{rejectUnauthorized:true}});
  expect(authSmtpOptions({...smtp,NODE_ENV:"development"})).toEqual({host:"127.0.0.1",port:1025,secure:false,ignoreTLS:true});
 });
});
