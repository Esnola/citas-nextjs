import { Badge } from "@/components/ui/badge";
import { getAppointmentStatus } from "@/lib/appointment-status";
import { cn } from "@/lib/utils";

export function AppointmentStatusBadge({status, className}: {status: string; className?: string}) {
  const presentation = getAppointmentStatus(status);
  return <Badge data-status={status} className={cn(presentation.className, "management-badge", className)}>{presentation.label}</Badge>;
}
