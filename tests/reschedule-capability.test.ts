import { describe,it,expect } from "vitest";
import { createHmac } from "node:crypto";
import { issueRescheduleCapability,readRescheduleCapability,assertRescheduleCapability } from "../src/server/services/reschedule-capability";
const secret="fixture-only-secret".repeat(3);
const value={id:"11111111-1111-4111-8111-111111111111",version:2,expires:2000000000};
function legacyToken(input:typeof value=value){
 const payload=Buffer.from(JSON.stringify(input)).toString("base64url");
 return payload+"."+createHmac("sha256",secret).update("appointment-reschedule:v1:"+payload).digest("base64url");
}
const appointment={...value,status:"confirmed",starts_at:new Date("2040-01-01Z")};
describe("appointment-scoped reschedule capability (no external services)",()=>{
 it("roundtrips only the appointment/version/deadline, not a patient identity",()=>{
  const token=issueRescheduleCapability(value,secret);
  expect(readRescheduleCapability(token,secret)).toEqual(value);
  expect(()=>assertRescheduleCapability(value,appointment,new Date("2030-01-01Z"))).not.toThrow();
  expect(token).toMatch(/^[A-Za-z0-9_-]{54}$/);
  expect(Buffer.from(token,"base64url")).toHaveLength(40);
 });
 it("rejects changed payload/signature, another secret and malformed/oversized values",()=>{
  const token=issueRescheduleCapability(value,secret);
  const changed=Buffer.from(token,"base64url");changed[0]^=1;
  const changedTag=Buffer.from(token,"base64url");changedTag[24]^=1;
  // 40 bytes leave four unused bits: a different spelling of the same bytes is invalid.
  const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
  const noncanonical=token.slice(0,-1)+alphabet[alphabet.indexOf(token.at(-1)!)+1];
  for(const input of [undefined,"",token+".extra",token.slice(1),token+"A",token+"==",
   changed.toString("base64url"),changedTag.toString("base64url"),noncanonical,"x".repeat(401)]){
   expect(()=>readRescheduleCapability(input,secret)).toThrow("RESCHEDULE_LINK_INVALID");
  }
  expect(()=>readRescheduleCapability(token,secret+"different")).toThrow("RESCHEDULE_LINK_INVALID");
 });
 it("cannot reuse a signature from another purpose or the legacy domain",()=>{
  const payload=Buffer.from(issueRescheduleCapability(value,secret),"base64url").subarray(0,24);
  for(const domain of ["","appointment-reschedule:v1:"]){
   const signature=createHmac("sha256",secret).update(domain).update(payload).digest().subarray(0,16);
   expect(()=>readRescheduleCapability(Buffer.concat([payload,signature]).toString("base64url"),secret)).toThrow("RESCHEDULE_LINK_INVALID");
  }
 });
 it("continues to accept old signed links and reject altered legacy signatures",()=>{
  const token=legacyToken();
  expect(readRescheduleCapability(token,secret)).toEqual(value);
  const [payload,signature]=token.split(".");
  expect(()=>readRescheduleCapability(payload+"."+(signature[0]==="A"?"B":"A")+signature.slice(1),secret)).toThrow("RESCHEDULE_LINK_INVALID");
  expect(()=>readRescheduleCapability(token,secret+"different")).toThrow("RESCHEDULE_LINK_INVALID");
  expect(()=>assertRescheduleCapability(readRescheduleCapability(token,secret),{...appointment,version:3},new Date("2030-01-01Z"))).toThrow("RESCHEDULE_LINK_INVALID");
 });
 it("roundtrips uint32 boundaries and retains issuance outside their range",()=>{
  for(const version of [1,0xffffffff,0x100000000])for(const expires of [1,0xffffffff,0x100000000]){
   const input={...value,version,expires};
   expect(readRescheduleCapability(issueRescheduleCapability(input,secret),secret)).toEqual(input);
  }
 });
 it("rejects other appointments, stale versions, consumed/cancelled/completed/no-show and past appointments",()=>{
  for(const changed of [{id:"22222222-2222-4222-8222-222222222222"},{version:3},{status:"cancelled"},{status:"completed"},{status:"no_show"},{starts_at:new Date("2020-01-01Z")}]){
   expect(()=>assertRescheduleCapability(value,{...appointment,...changed},new Date("2030-01-01Z"))).toThrow("RESCHEDULE_LINK_INVALID");
  }
 });
 it("expires at the exact deadline, not one millisecond later",()=>{
  expect(()=>assertRescheduleCapability(value,appointment,new Date(value.expires*1000-1))).not.toThrow();
  expect(()=>assertRescheduleCapability(value,appointment,new Date(value.expires*1000))).toThrow("RESCHEDULE_LINK_INVALID");
 });
});
