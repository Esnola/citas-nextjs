import { requirePatient } from "@/server/identity/guards";
import { db } from "@/server/db";
import { detail,publicReadiness } from "@/server/services/scheduling";
import BookingWizard from "@/app/reservar/wizard";
import ChangeRequest from "./change-request";
export const dynamic="force-dynamic";
export default async function ReschedulePage({params}:{params:Promise<{id:string}>}){
 const actor=await requirePatient(),{id}=await params;
 const data=await detail(db(),{id:Number(actor.id),role:actor.role},id),ready=await publicReadiness(db());
 return <section><h1>Cambia tu horario</h1><p>Tu cita actual se conserva si el nuevo horario no está disponible.</p>{data.appointment.canReschedule&&<ChangeRequest id={id}/>}<BookingWizard enabled={ready.enabled&&data.appointment.canReschedule} channels={ready.channels} rescheduleId={id} clinicTimezone={ready.clinicTimezone}/></section>;
}
