"use client";
import { Button } from "@/components/ui/button";
export default function Error({reset}:{reset:()=>void}) {return <section><h1 className="text-3xl font-semibold">No podemos mostrar esta sección</h1><p className="my-5 text-muted">Inténtalo de nuevo más tarde.</p><Button onClick={reset}>Volver a intentar</Button></section>;}
