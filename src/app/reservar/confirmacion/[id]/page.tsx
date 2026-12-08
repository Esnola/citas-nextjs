import AppointmentPage from "@/app/mis-citas/[id]/page";
export const dynamic="force-dynamic";
export default async function ConfirmationPage({params}:{params:Promise<{id:string}>}){
 // Reuse the server-side session/ownership guard and patient DTO whitelist.
 return AppointmentPage({params,searchParams:Promise.resolve({confirmada:"1"})});
}
