import { requireAdmin } from "@/server/identity/guards";
import { AdminShell } from "@/components/admin-shell";
import "./admin.css";
export const dynamic="force-dynamic";
export default async function Layout({children}:{children:React.ReactNode}){await requireAdmin();return <AdminShell>{children}</AdminShell>;}
