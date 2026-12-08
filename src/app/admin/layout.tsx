import { requireAdmin } from "@/server/identity/guards";
export const dynamic="force-dynamic";
export default async function Layout({children}:{children:React.ReactNode}){await requireAdmin();return <>{children}</>;}
