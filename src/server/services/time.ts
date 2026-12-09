import { Temporal } from "@js-temporal/polyfill";
import { addMinutes, addHours } from "date-fns";
import { TZDate } from "@date-fns/tz";
import { z } from "zod";
export const timezone=z.string().max(100).refine(v=>{try{new Intl.DateTimeFormat("en",{timeZone:v});return true;}catch{return false;}});
export const utc=z.iso.datetime({offset:false}).refine(v=>v.endsWith("Z"));
export const localDate=z.iso.date();
export function addDaysLocal(now:Date,days:number,zone:string){
 return new Date(Temporal.Instant.from(now.toISOString()).toZonedDateTimeISO(zone).add({days}).epochMilliseconds);
}
// Temporal explicitly resolves folds/gaps. date-fns/tz alone has no possible-instants interface.
export function localInstants(date:string,time:string,zone:string):Date[]{
 const plain=Temporal.PlainDateTime.from(`${date}T${time.slice(0,5)}`);
 const early=plain.toZonedDateTime(zone,{disambiguation:"earlier"});
 const late=plain.toZonedDateTime(zone,{disambiguation:"later"});
 return [...new Set([early,late].filter(t=>t.toPlainDateTime().equals(plain)).map(t=>t.epochMilliseconds))].map(t=>new Date(t));
}
export function boundary(date:string,time:string,zone:string,closing=false){
 const values=localInstants(date,time,zone);
 if(values.length) return values[closing?values.length-1:0];
 const plain=Temporal.PlainDateTime.from(`${date}T${time.slice(0,5)}`);
 const prior=plain.toZonedDateTime(zone,{disambiguation:"earlier"});
 const transition=prior.getTimeZoneTransition("next");
 return new Date((transition??plain.toZonedDateTime(zone,{disambiguation:"later"})).epochMilliseconds);
}
export function dateInZone(now:Date,zone:string){return Temporal.Instant.from(now.toISOString()).toZonedDateTimeISO(zone).toPlainDate().toString();}
export function nextDate(date:string){return Temporal.PlainDate.from(date).add({days:1}).toString();}
export function dateSpan(from:string,to:string){return Temporal.PlainDate.from(from).until(Temporal.PlainDate.from(to)).days;}
export function dayOfWeek(date:string){return Temporal.PlainDate.from(date).dayOfWeek%7;}
export function label(start:Date,zone:string){
 const d=new TZDate(start,zone);
 return new Intl.DateTimeFormat("es-ES",{timeZone:zone,weekday:"short",day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}).format(d);
}
export function expandRule(date:string,start:string,end:string,duration:number,zone:string){
 const open=boundary(date,start,zone),close=boundary(date,end,zone,true);
 const starts:Date[]=[];
 let nominal=Temporal.PlainDateTime.from(`${date}T${start.slice(0,5)}`);
 const last=Temporal.PlainDateTime.from(`${date}T${end.slice(0,5)}`);
 while(Temporal.PlainDateTime.compare(nominal,last)<0){
  for(const instant of localInstants(date,nominal.toPlainTime().toString(),zone)){
   if(instant>=open && addMinutes(instant,duration)<=close) starts.push(instant);
  }
  nominal=nominal.add({minutes:duration});
 }
 return starts.sort((a,b)=>+a-+b);
}
export {addMinutes,addHours};
