import { beforeEach,it,expect,vi } from "vitest";
const mocks=vi.hoisted(()=>({construct:vi.fn(),query:vi.fn(),end:vi.fn()}));
vi.mock("pg",()=>({Pool:class{
 private role:string;
 constructor(config:{connectionString:string}){
  mocks.construct(config);this.role=new URL(config.connectionString).username;
 }
 query(sql:string){return mocks.query(this.role,sql);}
 end(){mocks.end();return Promise.resolve();}
}}));
import { openTestDatabases } from "./helpers/test-database";
const pair={
 TEST_DATABASE_URL:"postgresql://citas_app:fixture-only@127.0.0.1:5432/clinic_test",
 TEST_MIGRATION_DATABASE_URL:"postgresql://citas_migrator:fixture-only@127.0.0.1:5432/clinic_test",
};
beforeEach(()=>{
 vi.clearAllMocks();
 mocks.query.mockResolvedValue({rows:[{name:"clinic_test"}]});
});
it("does not construct any pool for a mixed application/migration target",async()=>{
 await expect(openTestDatabases({...pair,TEST_DATABASE_URL:pair.TEST_DATABASE_URL.replace("clinic_test","production")})).rejects.toThrow();
 expect(mocks.construct).not.toHaveBeenCalled();expect(mocks.query).not.toHaveBeenCalled();
});
it.each(["citas_app","citas_migrator"])("permits no fixture writes when %s reports a different actual database",async(role)=>{
 mocks.query.mockImplementation(async(currentRole:string)=>({rows:[{name:currentRole===role ? "other_test" : "clinic_test"}]}));
 const fixture=vi.fn();
 await expect(openTestDatabases(pair).then(fixture)).rejects.toThrow();
 expect(fixture).not.toHaveBeenCalled();
 expect(mocks.query).toHaveBeenCalledTimes(2);
 expect(mocks.query.mock.calls.every(call=>call[1]==="SELECT current_database() AS name")).toBe(true);
 expect(mocks.end).toHaveBeenCalledTimes(2);
});
it("redacts probe errors and closes both pools before surfacing the refusal",async()=>{
 mocks.query.mockRejectedValue(new Error("sensitive-test-password"));
 await expect(openTestDatabases(pair)).rejects.toThrow("Test database preflight failed");
 await expect(openTestDatabases(pair)).rejects.not.toThrow("sensitive-test-password");
 expect(mocks.end).toHaveBeenCalledTimes(4);
});
it("returns both pools only after both actual database probes match the validated pair",async()=>{
 const databases=await openTestDatabases(pair);
 expect(mocks.construct).toHaveBeenCalledTimes(2);
 expect(mocks.query).toHaveBeenCalledTimes(2);
 expect(databases.config.database).toBe("clinic_test");
 await Promise.all([databases.app.end(),databases.migrator.end()]);
});
