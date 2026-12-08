import { defineConfig } from "vitest/config";
import path from "node:path";
export default defineConfig({
 resolve:{alias:{"@":path.resolve("src"),"server-only":path.resolve("tests/server-only.ts")}},
 test:{include:["tests/**/*.test.ts"],environment:"node",fileParallelism:false,testTimeout:15000,hookTimeout:30000},
});
