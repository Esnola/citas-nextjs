import "server-only";
import { after } from "next/server";
import { db } from "../db";
import { transportConfig } from "./notification-http";
import { dispatch } from "./notification-engine";
export function wakeDispatcher(){
 const config=transportConfig();
 if(!config.enabled&&!config.testPhoneAllowlist.length)return;
 // Called only after a successful service commit. Durable cron is the fallback;
 // failures here never roll back appointments or claim that delivery occurred.
 after(async()=>{try{await dispatch(db(),config);}catch{/* Persisted outbox remains. No sensitive logs. */}});
}
