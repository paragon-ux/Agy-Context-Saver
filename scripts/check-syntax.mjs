#!/usr/bin/env node
// Runs `node --check` on every .mjs file under scripts/, lib/ and bin/. Exit 1 if any file fails to parse.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules") continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full);
    else if (e.name.endsWith(".mjs")) files.push(full);
  }
};
for (const d of ["scripts", "lib", "bin"]) if (fs.existsSync(path.join(root, d))) walk(path.join(root, d));

let failed = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, ["--check", f], { encoding: "utf8" });
  if (r.status !== 0) {
    failed++;
    console.error(`SYNTAX ERROR ${path.relative(root, f)}\n${(r.stderr || "").trim().split("\n").slice(0, 4).join("\n")}`);
  }
}
console.log(failed ? `${failed} of ${files.length} files failed node --check` : `${files.length} files passed node --check`);
process.exit(failed ? 1 : 0);
