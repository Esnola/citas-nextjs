import { requirePatient } from "@/server/identity/guards";
import { SignOutButton } from "@/components/sign-out-button";
import Link from "next/link";
export default async function Page(){const identity=await requirePatient();return <section><h1 className="text-3xl font-semibold">Tu cuenta</h1><p className="mt-4 text-muted">Has accedido de forma segura. La gestión de tus citas se incorporará en las siguientes fases.</p>{identity.role==="admin" && <Link href="/admin" className="mt-6 inline-block underline">Ir a administración</Link>}<SignOutButton/></section>;}
