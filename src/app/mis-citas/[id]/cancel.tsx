"use client";
import { useState,useRef } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
export default function CancelButton({id}:{id:string}){
 const [confirm,setConfirm]=useState(false),[pending,setPending]=useState(false),[error,setError]=useState("");const router=useRouter(),key=useRef<string|null>(null);
 if(!confirm)return <Button variant="secondary" onClick={()=>setConfirm(true)}>Cancelar cita</Button>;
 return <div><p>¿Quieres cancelar esta cita?</p><Button disabled={pending} onClick={async()=>{
  setPending(true);key.current??=crypto.randomUUID();try{const r=await fetch(`/api/v1/appointments/${id}/cancel`,{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":key.current},body:"{}"});const v=await r.json();if(!r.ok)throw new Error(v.error.message);router.refresh();setConfirm(false);}catch(e){setError((e as Error).message);}finally{setPending(false);}
 }}>Sí, cancelar cita</Button> <Button variant="secondary" disabled={pending} onClick={()=>setConfirm(false)}>Conservar cita</Button><p role="status">{error}</p></div>;
}
