export class BusinessError extends Error {
 constructor(public code:string,public status=409){super(code);}
}
export function fail(code:string,status=409):never{throw new BusinessError(code,status);}
