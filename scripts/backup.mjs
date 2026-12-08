#!/usr/bin/env node
// No credentials on argv, no plaintext dump on disk. Passphrase comes from a 0600 file.
import { spawn } from "node:child_process";
import { stat,rename,unlink,mkdir } from "node:fs/promises";
import { dirname,resolve } from "node:path";
const args=process.argv.slice(2),dry=args.includes("--dry-run"),restore=args.includes("--restore");
const fileArg=args.find(x=>!x.startsWith("--"));
function refuse(message){throw new Error(message);}
function database(value){
 if(!value)refuse("Configure BACKUP_DATABASE_URL and, for restore, RESTORE_DATABASE_URL via secure environment.");
 const u=new URL(value);if(!["postgres:","postgresql:"].includes(u.protocol))refuse("PostgreSQL URL required.");
 return {url:value,host:u.hostname,port:u.port||"5432",name:decodeURIComponent(u.pathname.slice(1)),user:decodeURIComponent(u.username),password:decodeURIComponent(u.password),sslmode:u.searchParams.get("sslmode")??process.env.PGSSLMODE??"prefer"};
}
function connection(db){return {...process.env,PGDATABASE:db.name,PGHOST:db.host,PGPORT:db.port,PGUSER:db.user,PGPASSWORD:db.password,PGSSLMODE:db.sslmode};}
function launch(cmd,args,environment=process.env){const p=spawn(cmd,args,{env:environment,stdio:["pipe","pipe","pipe"]});p.stderr.resume();const done=new Promise((resolve,reject)=>{p.on("error",()=>reject(new Error(`Missing executable: ${cmd}`)));p.on("close",code=>code===0?resolve():reject(new Error(`${cmd} failed; credentials and raw errors intentionally withheld.`)));});return {p,done};}
async function main(){
 const source=database(process.env.BACKUP_DATABASE_URL),target=restore?database(process.env.RESTORE_DATABASE_URL):source;
 if(!fileArg)refuse("Usage: node scripts/backup.mjs [--dry-run] [--restore] /secure/path/backup.enc");
 if(restore&&(!/^[a-z][a-z0-9_]*_restore_test$/.test(target.name)||(target.host===source.host&&target.port===source.port&&target.name===source.name)))refuse("Restore refused: require distinct pre-created empty *_restore_test database.");
 const key=process.env.BACKUP_PASSPHRASE_FILE;if(!key)refuse("Set BACKUP_PASSPHRASE_FILE to a private file outside the source tree.");
 const metadata=await stat(key);if(!metadata.isFile()||(metadata.mode&0o077)!==0)refuse("Passphrase file must be mode 0600 (or stricter).");
 const file=resolve(fileArg);if(restore)await stat(file);
 if(dry){console.log(`Preflight OK: ${restore?"restore to isolated *_restore_test":"encrypted backup"}. No database changed. Required binaries: pg_dump, pg_restore, psql, openssl.`);return;}
 await mkdir(dirname(file),{recursive:true,mode:0o700});
 const cryptArgs=["enc","-aes-256-cbc","-pbkdf2","-iter","250000","-pass",`file:${key}`];
 if(!restore){
  const tmp=file+"."+process.pid+".partial";
  const dump=launch("pg_dump",["--format=custom","--no-password"],connection(source));
  const crypt=launch("openssl",[...cryptArgs,"-salt","-out",tmp]);dump.p.stdout.pipe(crypt.p.stdin);crypt.p.stdin.on("error",()=>{});
  try{await Promise.all([dump.done,crypt.done]);await rename(tmp,file);console.log("Encrypted backup complete. Validate by isolated restore; store off-host with restricted access.");}
  catch(e){dump.p.kill();crypt.p.kill();await unlink(tmp).catch(()=>{});throw e;}
 }else{
  // Require an empty application schema; never clean/drop an existing target automatically.
  const probe=launch("psql",["--no-password","-X","-A","-t","-v","ON_ERROR_STOP=1","-c","SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"],connection(target));
  let count="";probe.p.stdout.on("data",x=>{count+=x;});await probe.done;if(count.trim()!=="0")refuse("Restore target is not empty; create another isolated *_restore_test database.");
  const crypt=launch("openssl",[...cryptArgs,"-d","-in",file]);
  const load=launch("pg_restore",["--no-password","--exit-on-error","--no-owner","--no-comments","--dbname",target.name],connection(target));
  crypt.p.stdout.pipe(load.p.stdin);load.p.stdin.on("error",()=>{});
  try{await Promise.all([crypt.done,load.done]);console.log("Isolated restore complete. Keep gates disabled and verify schema checksums, row counts, authentication and agenda before any recovery decision.");}
  catch(e){crypt.p.kill();load.p.kill();throw e;}
 }
}
main().catch(e=>{console.error(e instanceof TypeError?"Invalid configuration. No credential details printed.":e.message);process.exitCode=1;});
