import { withTestFixtures } from "../tests/helpers/fixture-lifecycle";
import { migrate } from "../db/runner";
import { seed } from "../db/seeds";
export default async function preflight(){
 await withTestFixtures(process.env,async({migrator})=>{
  await migrate(migrator,"db/migrations");await seed(migrator);
 });
}
