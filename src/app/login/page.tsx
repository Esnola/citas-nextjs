import { env } from "@/server/env";
import LoginForm from "../acceso/form";
export const dynamic="force-dynamic";
export default async function Login({searchParams}:{searchParams:Promise<{returnTo?:string}>}){
 const {returnTo}=await searchParams;
 const safe=returnTo==="/"||returnTo==="/reservar"||/^\/mis-citas(?:\/[a-f0-9-]+(?:\/reprogramar)?)?$/.test(returnTo??"")?returnTo:"/mis-citas";
 return <section className="max-w-lg"><p className="eyebrow">Tu espacio</p><h1>Accede con tu correo</h1><p>El enlace es de un solo uso y caduca a las 24 horas. Tu selección se conserva y se vuelve a comprobar al confirmar.</p><LoginForm enabled={env().AUTH_EMAIL_ENABLED} returnTo={safe}/></section>;
}
