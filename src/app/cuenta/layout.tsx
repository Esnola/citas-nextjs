import { requirePatient } from "@/server/identity/guards";
export const dynamic="force-dynamic";
export default async function Layout({children}:{children:React.ReactNode}){await requirePatient();return <>{children}</>;}
