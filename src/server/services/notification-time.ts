import { format } from "date-fns";
import { TZDate } from "@date-fns/tz";
import { es } from "date-fns/locale";
export function formatInTimeZone(date:Date,timezone:string,part:"date"|"time"){
 return format(new TZDate(date,timezone),part==="date"?"EEEE d 'de' MMMM":"HH:mm",{locale:es});
}
