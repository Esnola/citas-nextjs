"use client";
import { useEffect,useId,useLayoutEffect,useRef,useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { clockLabel,clockMinutes,timeInputPattern } from "@/lib/working-hours";

export { timeInputPattern };
type Props={label:string;accessibleLabel:string;value:string;onChange:(value:string)=>void;required?:boolean;disabled?:boolean;minMinutes?:number};
const suggestions=Array.from({length:49},(_,n)=>{
 const minutes=8*60+n*15;
 return `${String(Math.floor(minutes/60)).padStart(2,"0")}:${String(minutes%60).padStart(2,"0")}`;
});
const validTime=new RegExp("^"+timeInputPattern+"$");

/** One writable field and an explicitly positioned, keyboard-accessible quarter-hour panel. */
export function TimeInput({label,accessibleLabel,value,onChange,required=true,disabled=false,minMinutes=0}:Props){
 const id=useId(),[touched,setTouched]=useState(false),[open,setOpen]=useState(false),[active,setActive]=useState(0);
 const root=useRef<HTMLDivElement>(null),input=useRef<HTMLInputElement>(null),panel=useRef<HTMLDivElement>(null),restoringFocus=useRef(false);
 const [position,setPosition]=useState({top:0,left:0,width:320,maxHeight:560,transform:"none"});
 const minutes=clockMinutes(value);
 const outOfRange=minutes!==null&&minutes<minMinutes;
 const invalid=touched&&(value===""?required:!validTime.test(value)||outOfRange);
 const options=suggestions.filter(time=>clockMinutes(time)!>=minMinutes);
 const rangeError=minMinutes>1439?"No queda una hora válida en este día. Revisa el horario anterior.":`La hora debe ser igual o posterior a ${clockLabel(minMinutes)}.`;
 useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
 function show(){
  if(disabled)return;
  setActive(Math.max(0,options.indexOf(value)));setOpen(true);
 }
 function closeAndFocus(){
  setOpen(false);restoringFocus.current=true;input.current?.focus();
  // If the input already had focus, no focus event consumed this flag.
  restoringFocus.current=false;
 }
 useLayoutEffect(()=>{
  if(!open||disabled)return;
  function place(){
   const rect=input.current?.getBoundingClientRect();if(!rect)return;
   const width=Math.min(320,window.innerWidth-32),below=window.innerHeight-rect.bottom-24,above=rect.top-24;
   const upwards=below<360&&above>below,maxHeight=Math.max(0,Math.min(560,upwards?above:below));
   setPosition({width,maxHeight,left:Math.max(16,Math.min(rect.left,window.innerWidth-width-16)),
    top:upwards?rect.top-8:rect.bottom+8,transform:upwards?"translateY(-100%)":"none"});
  }
  place();window.addEventListener("resize",place);window.addEventListener("scroll",place,true);
  return()=>{window.removeEventListener("resize",place);window.removeEventListener("scroll",place,true);};
 },[open,disabled]);
 useEffect(()=>{
  if(!open)return;
  const outside=(event:PointerEvent)=>{
   const target=event.target as Node;
   if(!root.current?.contains(target)&&!panel.current?.contains(target))setOpen(false);
  };
  document.addEventListener("pointerdown",outside);
  return()=>document.removeEventListener("pointerdown",outside);
 },[open]);
 useEffect(()=>{
  if(open&&!disabled)panel.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
 },[open,disabled]);
 function leftControl(target:EventTarget|null){
  const node=target as Node|null;
  if(!node||(!root.current?.contains(node)&&!panel.current?.contains(node)))setOpen(false);
 }
 function focusOption(index:number){
  const next=Math.max(0,Math.min(options.length-1,index));setActive(next);
  panel.current?.querySelector<HTMLButtonElement>(`[data-time-index="${next}"]`)?.focus();
 }
 return <div className="time-input" ref={root}>
  <label htmlFor={id}>{label}</label>
  <div className="time-input-control">
  <input ref={input} id={id} type="text" inputMode="numeric" role="combobox" aria-autocomplete="none"
   aria-haspopup="dialog" aria-expanded={open&&!disabled} aria-controls={open&&!disabled?id+"-panel":undefined}
   aria-label={`${accessibleLabel}: HH:mm en formato 24 h`} aria-invalid={invalid||undefined}
   aria-describedby={invalid?id+"-error":undefined}
   placeholder="HH:mm" pattern={timeInputPattern} maxLength={5} required={required} disabled={disabled}
   autoComplete="off" value={value} onFocus={()=>{if(!restoringFocus.current)show();}}
   onClick={()=>{if(!open)show();}} onBlur={e=>{setTouched(true);leftControl(e.relatedTarget);}} onInvalid={()=>setTouched(true)}
   onKeyDown={e=>{
    if(e.key==="Escape"){e.preventDefault();e.stopPropagation();setOpen(false);}
    if(e.key==="ArrowDown"){
     e.preventDefault();show();
     requestAnimationFrame(()=>panel.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus());
    }
   }}
   onChange={e=>{
    setTouched(false);const text=e.target.value;
    onChange(/^\d{3,4}$/.test(text)?`${text.slice(0,2)}:${text.slice(2)}`:text);
   }}/>
   <svg aria-hidden="true" className="time-input-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/></svg>
  </div>
  {open&&!disabled&&createPortal(<div ref={panel} id={id+"-panel"} role="dialog" aria-label={`${accessibleLabel}: elegir horario`}
   className="time-picker" style={position} onBlur={e=>leftControl(e.relatedTarget)}
   onPointerDown={e=>{if((e.target as HTMLElement).closest("button"))e.preventDefault();}}
   onKeyDown={e=>{
    if(e.key==="Escape"){e.preventDefault();e.stopPropagation();closeAndFocus();return;}
    const changes:Record<string,number>={ArrowLeft:-1,ArrowRight:1,ArrowUp:-4,ArrowDown:4};
    if(e.key in changes){e.preventDefault();focusOption(active+changes[e.key]);}
    if(e.key==="Home"||e.key==="End"){e.preventDefault();focusOption(e.key==="Home"?0:options.length-1);}
   }}>
   <header><strong>Horario</strong><span>08:00 – 20:00</span></header>
   <div className="time-picker-grid" role="group" aria-label="Horas cada 15 minutos">{options.map((time,index)=><Button
    key={time} type="button" data-time-index={index} className="time-picker-option" disabled={disabled}
    variant={value===time?"default":"secondary"} aria-pressed={value===time} tabIndex={active===index?0:-1}
    onFocus={()=>setActive(index)} onClick={()=>{onChange(time);setTouched(false);closeAndFocus();}}>{time}</Button>)}</div>
   {!options.length&&<p className="time-picker-empty">{minMinutes>1439?rangeError:"No hay sugerencias en este rango. Puedes escribir una hora válida a mano."}</p>}
  </div>,document.body)}
  {invalid&&<small id={id+"-error"} className="form-message" role="alert">{outOfRange||minMinutes>1439?rangeError:"Introduce una hora válida en formato HH:mm (00:00–23:59)."}</small>}
 </div>;
}
