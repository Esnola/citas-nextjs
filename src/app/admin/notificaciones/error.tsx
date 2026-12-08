"use client";
import { Button } from "@/components/ui/button";
export default function Error({reset}: {reset: () => void}) {
  return <section className="booking-panel" role="alert"><h1>No se pudo cargar el historial</h1><p>Vuelve a intentarlo. Si el problema persiste, contacta con administración.</p><div className="actions"><Button onClick={reset}>Volver a intentar</Button></div></section>;
}
