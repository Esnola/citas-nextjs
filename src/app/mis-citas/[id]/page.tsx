import { AppointmentStatusBadge } from "@/components/appointment-status-badge";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requirePatient } from "@/server/identity/guards";
import { detail } from "@/server/services/scheduling";
import { BusinessError } from "@/server/services/errors";
import { label } from "@/server/services/time";
import CancelButton from "./cancel";
export const dynamic="force-dynamic";
export default async function AppointmentPage({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{confirmada?:string}>}){
 const actor=await requirePatient(),{id}=await params;
 let data;
 try{data=await detail(db(),{id:Number(actor.id),role:actor.role},id);}catch(e){if(e instanceof BusinessError&&e.status===404)notFound();throw e;}
 const a=data.appointment;
 return <section className="detail"><Link href="/mis-citas">← Mis citas</Link><p className="eyebrow">Detalle de tu visita</p><h1>{a.status==="cancelled"?"Cita cancelada":(await searchParams).confirmada?"Cita confirmada":"Tu cita"}</h1>
 <p className="intro">{label(new Date(a.startsAt),a.patientTimezone)}</p><p>Estado: <AppointmentStatusBadge status={a.status}/></p>
 {a.clinic.name&&<p>{a.clinic.name}<br/>{a.clinic.address}</p>}
 <p className="notice">La cita está guardada. Los avisos están programados en la aplicación; no se han enviado mensajes desde este entorno de preparación.</p>
 <p>Plazo de cambios: {label(new Date(a.cancellationDeadline),a.patientTimezone)}.</p>
 <div className="actions"><a href={`/api/v1/appointments/${a.id}/calendar.ics`}>Guardar en calendario</a>{a.canReschedule&&<Link href={`/mis-citas/${a.id}/reprogramar`}>Cambiar horario</Link>}{a.canCancel&&<CancelButton id={a.id}/>}</div>
 {a.rescheduledTo&&<Link href={`/mis-citas/${a.rescheduledTo}`}>Ver la nueva cita</Link>}
 {a.patientNotes&&<section><h2>Tu información para la clínica</h2><p className="whitespace-pre-wrap">{a.patientNotes}</p></section>}
 </section>;
}
