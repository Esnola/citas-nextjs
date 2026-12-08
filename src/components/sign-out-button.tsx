"use client";
import { useState } from "react";
import { signOut } from "next-auth/react";
import { Button } from "@/components/ui/button";
export function SignOutButton(){
 const [pending,setPending]=useState(false);const [error,setError]=useState("");
 return <div className="mt-8"><Button variant="secondary" disabled={pending} onClick={async()=>{
  setPending(true);setError("");
  try{await signOut({redirectTo:"/"});}catch{setError("No se pudo cerrar la sesión. Inténtalo de nuevo.");setPending(false);}
 }}>{pending ? "Cerrando sesión…" : "Cerrar sesión"}</Button><p aria-live="polite" className="mt-3 text-sm">{error}</p></div>;
}
