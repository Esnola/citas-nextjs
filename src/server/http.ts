import "server-only";
import { randomUUID } from "node:crypto";
export function errorResponse(code:string,message:string,status:number,headers:Record<string,string>={}){
 return Response.json({error:{code,message,details:{}},requestId:randomUUID()},{status,headers:{"Cache-Control":"private, no-store",...headers}});
}
