import RescheduleLink from "./reschedule-link";
export const dynamic="force-dynamic";
export const metadata={title:"Cambiar esta cita",robots:{index:false,follow:false},referrer:"no-referrer" as const};
export default function ChangeAppointmentPage(){
 return <section><h1>Cambia tu horario</h1><p>Este enlace solo permite cambiar la cita asociada. Tu cita actual se conserva si el nuevo horario no está disponible.</p><RescheduleLink/></section>;
}
