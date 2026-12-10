// Presentation only: database and API status values remain unchanged.
export const appointmentStatuses = {
  confirmed: {
    label: "Confirmada",
    className: "border-green-300 bg-green-100 text-green-900 dark:border-green-700 dark:bg-green-950 dark:text-green-200",
  },
  completed: {
    label: "Completada",
    className: "border-blue-300 bg-blue-100 text-blue-900 dark:border-blue-700 dark:bg-blue-950 dark:text-blue-200",
  },
  cancelled: {
    label: "Cancelada",
    className: "border-red-300 bg-red-100 text-red-900 dark:border-red-700 dark:bg-red-950 dark:text-red-200",
  },
  no_show: {
    label: "No asistió",
    className: "border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200",
  },
} as const;

export type AppointmentStatus = keyof typeof appointmentStatuses;

export const unknownAppointmentStatus = {
  label: "Estado desconocido",
  className: "border-gray-300 bg-gray-100 text-gray-900 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-200",
};

export function getAppointmentStatus(status: string) {
  return Object.hasOwn(appointmentStatuses, status)
    ? appointmentStatuses[status as AppointmentStatus]
    : unknownAppointmentStatus;
}
