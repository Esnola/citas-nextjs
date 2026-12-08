import "server-only";
import { envSchema, type Env } from "./env-schema";
let value: Env | undefined;
export function env(): Env {
  if (!value) {
    const result = envSchema.safeParse(process.env);
    if (!result.success) throw new Error(`Invalid server configuration: ${result.error.issues.map(i => i.path.join(".")).join(", ")}`);
    value = result.data;
  }
  return value;
}
