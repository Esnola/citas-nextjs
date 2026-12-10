"use client";

// UI-only contracts. The admin API owns validation, permissions and delivery gates.
export type MessageTemplate = {
  id?: string;
  name: string;
  kind: "confirmation" | "reschedule" | "cancellation" | "reminder";
  channel: "email" | "whatsapp";
  interactive: boolean;
  list: {title:string;footer:string;button:string;section:string};
  subject: string;
  body: string;
  buttons: { label: string; reply: string; action: "reply" | "confirm" | "cambiar" | "anular"; description: string }[];
  version: number;
};

export type Conversation = {
  id: string;
  phone: string;
  display_name: string | null;
  last_message_at: string | null;
  updated_at: string;
};

export type ConversationMessage = {
  id: string;
  direction: "inbound" | "outbound";
  body: string;
  sent_at: string | null;
  status: string;
};

export type ConversationList = {
  conversations: Conversation[];
  nextCursor?: string | null;
  gates: { inbound: boolean; sync: boolean; replies: boolean };
};

export type ConversationThread = {
  conversation: Pick<Conversation, "id" | "phone" | "display_name">;
  messages: ConversationMessage[];
  nextCursor?: string | null;
};

export class AdminMessagingError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "AdminMessagingError";
  }
}

export async function adminMessagingRequest<T>(
  path: string,
  options: { method?: "GET" | "POST" | "PUT" | "DELETE"; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const response = await fetch(`/api/admin/${path}`, {
    method: options.method ?? "GET",
    cache: "no-store",
    credentials: "same-origin",
    headers: { Accept: "application/json", ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}) },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    signal: options.signal,
  });
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    let message = response.status === 401 ? "Tu sesión ha caducado. Vuelve a iniciar sesión."
      : response.status === 403 ? "No tienes permisos de administración."
      : response.status === 503 ? "Operación deshabilitada: el transporte sigue cerrado."
      : "No se pudo completar la operación. Vuelve a cargar antes de intentarlo de nuevo.";
    if (result && typeof result === "object" && "error" in result) {
      const error = result.error;
      if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
        message = error.message;
      }
    }
    throw new AdminMessagingError(message, response.status);
  }
  if (!result || typeof result !== "object") {
    throw new Error("Respuesta no disponible. Vuelve a cargar; no se ha podido confirmar la operación.");
  }
  return result as T;
}

export function messagingError(error: unknown) {
  return error instanceof Error ? error.message : "No se pudo conectar. Inténtalo de nuevo.";
}

export function messageDate(value: string | null,timezone="Europe/Madrid") {
  if (!value) return "Sin fecha registrada";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Fecha no disponible";
  return new Intl.DateTimeFormat("es-ES", {
    dateStyle: "short", timeStyle: "short", timeZone: timezone, hour12: false,
  }).format(date);
}
