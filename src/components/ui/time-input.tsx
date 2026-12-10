"use client";
import { useId } from "react";

export const timeInputPattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]";
type Props={label:string;accessibleLabel:string;value:string;onChange:(value:string)=>void;required?:boolean;disabled?:boolean};
const hours=Array.from({length:24},(_,n)=>String(n).padStart(2,"0"));
const minutes=Array.from({length:12},(_,n)=>String(n*5).padStart(2,"0"));

/** One controlled HH:mm value shared by the two dropdowns and the manual field. */
export function TimeInput({label,accessibleLabel,value,onChange,required=true,disabled=false}:Props){
 const id=useId(),[rawHour="",rawMinute=""]=value.split(":");
 const hour=/^(?:[01][0-9]|2[0-3])$/.test(rawHour)?rawHour:"";
 const minute=/^[0-5][0-9]$/.test(rawMinute)?rawMinute:"";
 // Manual minute precision is retained, never rounded to a five-minute option.
 const manualMinute=minute!==""&&!minutes.includes(minute);
 return <div className="time-input" role="group" aria-labelledby={id}>
  <span id={id} className="time-input-title">{label}</span>
  <div className="time-input-parts">
   <label>Hora<select aria-label={`${accessibleLabel}: hora`} value={hour} disabled={disabled}
    onChange={e=>onChange(`${e.target.value}:${minute}`)}>
    <option value="" disabled>HH</option>{hours.map(h=><option key={h} value={h}>{h}</option>)}
   </select></label>
   <label>Minutos<select aria-label={`${accessibleLabel}: minutos`} value={minute} disabled={disabled}
    onChange={e=>onChange(`${hour}:${e.target.value}`)}>
    <option value="" disabled>mm</option>{[...minutes,...(manualMinute?[minute]:[])].sort().map(m=><option key={m} value={m}>{m}{m===minute&&manualMinute?" (escrito)":""}</option>)}
   </select></label>
  </div>
  <label>Escribir HH:mm<input type="text" aria-label={`${accessibleLabel}: escribir HH:mm en formato 24 h`}
   placeholder="HH:mm" pattern={timeInputPattern} maxLength={5} required={required} disabled={disabled}
   autoComplete="off" value={value} onChange={e=>onChange(e.target.value)}/></label>
 </div>;
}
