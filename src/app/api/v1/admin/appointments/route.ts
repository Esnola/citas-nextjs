import { GET as get,POST as post } from "../[...segments]/route";
const context={params:Promise.resolve({segments:["appointments"]})};
export function GET(req:Request){return get(req,context);}
export function POST(req:Request){return post(req,context);}
