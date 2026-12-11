import { describe,it,expect } from "vitest";
import { createHmac } from "node:crypto";
import { issueRescheduleCapability,readRescheduleCapability,assertRescheduleCapability } from "../src/server/services/reschedule-capability";
const secret="fixture-only-secret".repeat(3);
const value={id:"11111111-1111-4111-8111-111111111111",version:2,expires:2000000000};
const appointment={...value,status:"confirmed",starts_at:new Date("2040-01-01Z")};
describe("appointment-scoped reschedule capability (no external services)",()=>{
 it("roundtrips only the appointment/version/deadline, not a patient identity",()=>{
  const token=issueRescheduleCapability(value,secret);
  expect(readRescheduleCapability(token,secret)).toEqual(value);
  expect(()=>assertRescheduleCapability(value,appointment,new Date("2030-01-01Z"))).not.toThrow();
  expect(Object.keys(JSON.parse(Buffer.from(token.split(".")[0],"base64url").toString()))).toEqual(["id","version","expires"]);
 });
 it("rejects changed payload/signature, another secret and malformed/oversized values",()=>{
  const token=issueRescheduleCapability(value,secret),[payload,signature]=token.split(".");
  const changed=Buffer.from(JSON.stringify({...value,id:"22222222-2222-4222-8222-222222222222"})).toString("base64url");
  for(const input of [undefined,"",token+".extra",payload+".short",changed+"."+signature,"x".repeat(401),
   payload+"."+(signature[0]==="A"?"B":"A")+signature.slice(1)]){
   expect(()=>readRescheduleCapability(input,secret)).toThrow("RESCHEDULE_LINK_INVALID");
  }
  expect(()=>readRescheduleCapability(token,secret+"different")).toThrow("RESCHEDULE_LINK_INVALID");
 });
 it("cannot reuse a signature from another purpose",()=>{
  const payload=issueRescheduleCapability(value,secret).split(".")[0];
  const unrelated=createHmac("sha256",secret).update(payload).digest("base64url");
  expect(()=>readRescheduleCapability(payload+"."+unrelated,secret)).toThrow("RESCHEDULE_LINK_INVALID");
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
