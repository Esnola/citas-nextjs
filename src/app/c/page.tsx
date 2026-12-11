import ChangeAppointmentPage from "../cambiar-cita/page";
// Serve the same page directly: no redirect can lose or expose the fragment.
export const dynamic="force-dynamic";
export const metadata={title:"Cambiar esta cita",robots:{index:false,follow:false},referrer:"no-referrer" as const};
export default ChangeAppointmentPage;
