import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const drizzleKit = path.join(root, "node_modules", ".bin", process.platform === "win32" ? "drizzle-kit.cmd" : "drizzle-kit");

for (const command of ["check", "generate"]) {
  const result = spawnSync(drizzleKit, [command], { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const status = spawnSync("git", ["status", "--porcelain", "--", "drizzle"], { cwd: root, encoding: "utf8" });
if (status.error) throw status.error;
if (status.status !== 0) process.exit(status.status ?? 1);
if (status.stdout.trim()) {
  console.error("Drizzle migrations are out of sync with db/schema.ts:\n" + status.stdout);
  process.exit(1);
}
console.log("Drizzle migrations match the schema.");
