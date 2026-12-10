import { AppointmentStatusBadge } from "@/components/appointment-status-badge";
import Link from "next/link";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { requirePatient } from "@/server/identity/guards";
import { list } from "@/server/services/scheduling";
import { label } from "@/server/services/time";
export const dynamic="force-dynamic";
export default async function Appointments({searchParams}:{searchParams:Promise<{cursor?:string}>}){
 const actor=await requirePatient();
 const query=await searchParams;
 const data=await list(db(),{id:Number(actor.id),role:actor.role},{...(query.cursor?{cursor:query.cursor}:{})},env().AUTH_SECRET);
 return <section><p className="eyebrow">Tu espacio</p><h1>Mis citas</h1><p className="intro">Consulta los detalles o gestiona tu próxima visita.</p><div className="appointment-list">{data.items.length?data.items.map(a=><article key={a.id}><p className="muted"><AppointmentStatusBadge status={a.status}/></p><h2>{label(new Date(a.startsAt),a.patientTimezone)}</h2><Link href={`/mis-citas/${a.id}`}>Ver y gestionar cita →</Link></article>):<p>Aún no tienes citas. <Link href="/reservar">Consultar horarios</Link></p>}</div>{data.nextCursor&&<Link href={"/mis-citas?cursor="+encodeURIComponent(data.nextCursor)}>Más citas</Link>}</section>;
}
