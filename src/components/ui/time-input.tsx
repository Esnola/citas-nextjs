"use client";
import { useId,useState } from "react";

export const timeInputPattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]";
type Props={label:string;accessibleLabel:string;value:string;onChange:(value:string)=>void;required?:boolean;disabled?:boolean};
const suggestions=Array.from({length:24*12},(_,n)=>`${String(Math.floor(n/12)).padStart(2,"0")}:${String((n%12)*5).padStart(2,"0")}`);
const validTime=new RegExp("^"+timeInputPattern+"$");

/** A single editable 24 h field with native suggestions; manual precision is never rounded. */
export function TimeInput({label,accessibleLabel,value,onChange,required=true,disabled=false}:Props){
 const id=useId(),[touched,setTouched]=useState(false);
 const invalid=touched&&(value===""?required:!validTime.test(value));
 return <div className="time-input">
  <label htmlFor={id}>{label}</label>
  <input id={id} type="text" inputMode="numeric" list={id+"-options"}
   aria-label={`${accessibleLabel}: HH:mm en formato 24 h`} aria-invalid={invalid||undefined}
   aria-describedby={invalid?id+"-error":undefined}
   placeholder="HH:mm" pattern={timeInputPattern} maxLength={5} required={required} disabled={disabled}
   autoComplete="off" value={value} onBlur={()=>setTouched(true)} onInvalid={()=>setTouched(true)}
   onChange={e=>{
    setTouched(false);
    const text=e.target.value;
    // A numeric mobile keyboard may have no colon: 0930 becomes 09:30.
    onChange(/^\d{3,4}$/.test(text)?`${text.slice(0,2)}:${text.slice(2)}`:text);
   }}/>
  <datalist id={id+"-options"}>{suggestions.map(time=><option key={time} value={time}/>)}</datalist>
  {invalid&&<small id={id+"-error"} className="form-message" role="alert">Introduce una hora válida en formato HH:mm (00:00–23:59).</small>}
 </div>;
}
