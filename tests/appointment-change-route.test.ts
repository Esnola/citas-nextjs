import { beforeEach,describe,it,expect,vi } from "vitest";
const mocks=vi.hoisted(()=>({quota:vi.fn(),reschedule:vi.fn(),wake:vi.fn()}));
vi.mock("@/server/services/api",async original=>({...await original<typeof import("@/server/services/api")>(),quota:mocks.quota}));
vi.mock("@/server/env",()=>({env:()=>({AUTH_URL:"http://localhost:3000"})}));
vi.mock("@/server/identity/guards",()=>({apiIdentity:vi.fn()}));
vi.mock("@/server/db",()=>({db:()=>({})}));
vi.mock("@/server/services/notification-wakeup",()=>({wakeDispatcher:mocks.wake}));
vi.mock("@/server/services/scheduling",async original=>({...await original<typeof import("@/server/services/scheduling")>(),rescheduleWithLink:mocks.reschedule}));
import { POST } from "../src/app/api/v1/appointment-change/route";
const details={startsAt:"2030-01-10T09:00:00.000Z",endsAt:"2030-01-10T09:30:00.000Z",clinic:{name:"Fixture",address:"",timezone:"Europe/Madrid"}};
function req(value:unknown={token:"fixture"},origin="http://localhost:3000"){
 return new Request("http://localhost:3000/api/v1/appointment-change",{method:"POST",headers:{origin,"Content-Type":"application/json"},body:JSON.stringify(value)});
}
beforeEach(()=>{vi.resetAllMocks();mocks.quota.mockResolvedValue(true);mocks.reschedule.mockResolvedValue(details);});
describe("limited appointment-change endpoint",()=>{
 it("previews without session/login and without waking delivery",async()=>{
  const response=await POST(req());
  expect(response.status).toBe(200);expect(await response.json()).toEqual(details);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(mocks.reschedule).toHaveBeenCalledWith({},"fixture",undefined);expect(mocks.wake).not.toHaveBeenCalled();
 });
 it("passes only the token and strict time selection",async()=>{
  const change={startsAt:details.startsAt,tz:"Europe/Madrid"};
  expect((await POST(req({token:"fixture",change}))).status).toBe(200);
  expect(mocks.reschedule).toHaveBeenCalledWith({},"fixture",change);expect(mocks.wake).toHaveBeenCalledOnce();
 });
 it("never accepts a caller's appointment ID, patient, role, notes or contact edits",async()=>{
  const change={startsAt:details.startsAt,tz:"Europe/Madrid"};
  for(const value of [{token:"fixture",id:"other"},{token:"fixture",actor:{id:1,role:"admin"}},{token:"fixture",change:{...change,notes:"private"}},{token:"fixture",change:{...change,patientId:2}},{token:"fixture",change:{...change,email:"other@example.invalid"}}]){
   expect((await POST(req(value))).status).toBe(422);
  }
  expect(mocks.reschedule).not.toHaveBeenCalled();
 });
 it("rejects absent/foreign origins, oversized bodies and exhausted quota",async()=>{
  expect((await POST(req(undefined,"https://evil.invalid"))).status).toBe(403);
  expect((await POST(req(undefined,""))).status).toBe(403);
  expect((await POST(req({token:"x".repeat(9000)}))).status).toBe(413);
  mocks.quota.mockResolvedValue(false);
  const limited=await POST(req());expect(limited.status).toBe(429);expect(limited.headers.get("Retry-After")).toBe("60");
  expect(mocks.reschedule).not.toHaveBeenCalled();
 });
});
