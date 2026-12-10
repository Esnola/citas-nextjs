"use client";
import { useEffect,useState } from "react";
import { Button } from "@/components/ui/button";

// POST only after the calendar is actually mounted, not on Link prefetch/GET.
// DB uniqueness makes refreshes, multiple tabs and StrictMode idempotent.
export default function ChangeRequest({id}:{id:string}){
 const [error,setError]=useState(""),[attempt,setAttempt]=useState(0);
 useEffect(()=>{
  let mounted=true;
  void fetch(`/api/v1/appointments/${id}/change-request`,{method:"POST"})
   .then(async r=>{if(!r.ok)throw new Error("No se ha podido avisar a la clínica de tu solicitud de cambio.");})
   .catch(()=>{if(mounted)setError("No se ha podido avisar a la clínica de tu solicitud de cambio.");});
  return ()=>{mounted=false;};
 },[id,attempt]);
 return error?<p role="status">{error} <Button variant="secondary" onClick={()=>{setError("");setAttempt(n=>n+1);}}>Reintentar aviso</Button></p>:null;
}
