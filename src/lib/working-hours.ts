/** Minute arithmetic on a single local working day: never wrap into tomorrow. */
export const timeInputPattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]";
export const afternoonBreakMinutes=60;
export function clockMinutes(value:string):number|null{
 if(!new RegExp("^"+timeInputPattern+"$").test(value))return null;
 const [hours,minutes]=value.split(":").map(Number);return hours*60+minutes;
}
export function clockLabel(minutes:number):string|null{
 if(!Number.isInteger(minutes)||minutes<0||minutes>1439)return null;
 return `${String(Math.floor(minutes/60)).padStart(2,"0")}:${String(minutes%60).padStart(2,"0")}`;
}
