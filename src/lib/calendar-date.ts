import { Temporal } from "@js-temporal/polyfill";
// A date-only clinic boundary must not inherit the browser's timezone or offset.
export function nextCalendarDate(date:string){
 return Temporal.PlainDate.from(date).add({days:1}).toString();
}
