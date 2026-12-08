import { it,expect } from "vitest";
import { localInstants,expandRule,addDaysLocal } from "../src/server/services/time";
import { canonicalOffsets } from "../src/server/services/notifications";
const cases=[
 ["Europe/Madrid","2026-03-29","2026-10-25","02:30",["2026-10-25T00:30:00.000Z","2026-10-25T01:30:00.000Z"]],
 ["America/New_York","2026-03-08","2026-11-01","01:30",["2026-11-01T05:30:00.000Z","2026-11-01T06:30:00.000Z"]],
] as const;
for(const [zone,spring,fall,time,expected] of cases){
 it(`${zone}: omits nonexistent starts and exposes both ambiguous instants`,()=>{
  expect(localInstants(spring,"02:30",zone)).toEqual([]);
  expect(localInstants(fall,time,zone).map(d=>d.toISOString())).toEqual(expected);
  const springSlots=expandRule(spring,"01:00","04:00",30,zone);
  expect(springSlots).toHaveLength(4);
  const fallSlots=expandRule(fall,"00:00","04:00",30,zone);
  expect(fallSlots).toHaveLength(10);
  expect(new Set(fallSlots.map(Number)).size).toBe(10);
 });
}
it("natural-day horizon differs from elapsed-day arithmetic across DST",()=>{
 const spring=new Date("2026-03-28T11:00:00Z"),fall=new Date("2026-10-24T10:00:00Z");
 expect(+addDaysLocal(spring,1,"Europe/Madrid")-+spring).toBe(23*3600000);
 expect(+addDaysLocal(fall,1,"Europe/Madrid")-+fall).toBe(25*3600000);
});
it("anchors grid at interval start, preserves exact closing and global snapshots",()=>{
 expect(expandRule("2028-02-29","09:00","13:00",45,"UTC").map(d=>d.toISOString().slice(11,16))).toEqual(["09:00","09:45","10:30","11:15","12:00"]);
 expect(expandRule("2028-02-29","09:00","12:00",90,"UTC")).toHaveLength(2);
 expect(expandRule("2028-02-29","09:00","10:00",30,"UTC")).toHaveLength(2);
 expect(canonicalOffsets([1440,1440,10080])).toEqual([120,1440,10080]);
});

it("nonexistent interval boundary resolves to first valid instant, not gap-preserving shift",async()=>{
 const {boundary}=await import("../src/server/services/time");
 expect(boundary("2026-03-29","02:30","Europe/Madrid").toISOString()).toBe("2026-03-29T01:00:00.000Z");
 expect(boundary("2026-03-08","02:30","America/New_York").toISOString()).toBe("2026-03-08T07:00:00.000Z");
});
it("exact notice/horizon boundaries inclusive; force only bypasses notice",async()=>{
 const {validateTiming}=await import("../src/server/services/scheduling");
 const now=new Date("2026-03-28T10:00:00Z");
 const s={min_notice_minutes:120,max_horizon_days:60,timezone:"Europe/Madrid"};
 expect(()=>validateTiming(new Date(+now+120*60000),s,now)).not.toThrow();
 expect(()=>validateTiming(new Date(+now+120*60000-1),s,now)).toThrow("TOO_SOON");
 expect(()=>validateTiming(new Date(+now+60000),s,now,true)).not.toThrow();
 expect(()=>validateTiming(new Date(+now-1),s,now,true)).toThrow("TIME_IN_PAST");
 const end=addDaysLocal(now,60,s.timezone);
 expect(()=>validateTiming(end,s,now,true)).not.toThrow();
 expect(()=>validateTiming(new Date(+end+1),s,now,true)).toThrow("HORIZON_EXCEEDED");
});

it("ambiguous local labels are distinguishable, with explicit zone/offset",async()=>{
 const {label}=await import("../src/server/services/time");
 const madrid=localInstants("2026-10-25","02:30","Europe/Madrid");
 const ny=localInstants("2026-11-01","01:30","America/New_York");
 expect(label(madrid[0],"Europe/Madrid")).not.toBe(label(madrid[1],"Europe/Madrid"));
 expect(label(ny[0],"America/New_York")).not.toBe(label(ny[1],"America/New_York"));
});

it("browser date-only boundary uses calendar library across month/year/leap rollover",async()=>{
 const {nextCalendarDate}=await import("../src/lib/calendar-date");
 expect(nextCalendarDate("2026-12-31")).toBe("2027-01-01");
 expect(nextCalendarDate("2026-04-30")).toBe("2026-05-01");
 expect(nextCalendarDate("2028-02-28")).toBe("2028-02-29");
 expect(nextCalendarDate("2028-02-29")).toBe("2028-03-01");
 expect(nextCalendarDate("2026-03-29")).toBe("2026-03-30");
 expect(()=>nextCalendarDate("not-a-date")).toThrow();
});
