import { requireAdmin } from "@/server/identity/guards";
import { SignOutButton } from "@/components/sign-out-button";
import { AdminPanel } from "@/components/admin-panel";
export default async function Page(){await requireAdmin();return <><AdminPanel/><SignOutButton/></>;}
