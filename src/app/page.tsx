import { db } from "@/server/db";
import { publicReadiness } from "@/server/services/scheduling";
import BookingWizard from "./reservar/wizard";
export const dynamic="force-dynamic";
export default async function Home(){
 let ready:{enabled:boolean;channels:("email"|"whatsapp")[];clinicTimezone:string}={enabled:false,channels:[],clinicTimezone:"Europe/Madrid"};
 try{ready=await publicReadiness(db());}catch{}
 return <div className="booking-layout"><section><p className="eyebrow">Tu próxima visita</p><h1>Elige cuándo<br/>te viene bien.</h1><p className="intro">Consulta los horarios y revisa tus datos antes de confirmar tu cita.</p><ol className="steps" aria-label="Proceso de reserva"><li><span>1</span> Día y hora</li><li><span>2</span> Tus datos y confirmación</li></ol><p className="muted">Los horarios pueden cambiar hasta que confirmes.</p></section><BookingWizard enabled={ready.enabled} channels={ready.channels} clinicTimezone={ready.clinicTimezone}/></div>;
}
