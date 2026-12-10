// SPDX-License-Identifier: Apache-2.0
//
// `node scripts/aiken.mjs check|build`
//   check: runs `aiken check` (validator unit tests) in ./aiken
//   build: runs `aiken build` and copies aiken/plutus.json -> src/plutus.json
//
// Uses `aiken` from PATH, or the binary in AIKEN_BIN. Install: https://aiken-lang.org/installation-instructions
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(root, "..", "..");
const projectDir = path.join(repoRoot, "on-chain");
const mode = process.argv[2] ?? "build";
const bin = process.env.AIKEN_BIN ?? "aiken";

if (!["check", "build"].includes(mode)) {
  console.error(`Unknown mode "${mode}" (expected check | build)`);
  process.exit(2);
}

const res = spawnSync(bin, [mode], { cwd: projectDir, stdio: "inherit" });
if (res.error || res.status !== 0) {
  console.error(
    `\n[fargo/cardano] \`${bin} ${mode}\` failed. Install Aiken v1.1.24+ (https://aiken-lang.org) or set AIKEN_BIN.`,
  );
  process.exit(res.status ?? 1);
}

if (mode === "build") {
  const src = path.join(projectDir, "plutus.json");
  const blueprintDest = path.join(repoRoot, "blueprint", "plutus.json");
  const dest = path.join(root, "src", "plutus.json");
  fs.copyFileSync(src, blueprintDest);
  fs.copyFileSync(src, dest);
  const bp = JSON.parse(fs.readFileSync(dest, "utf8"));
  console.log(`[fargo/cardano] Blueprint exported -> blueprint/plutus.json & src/plutus.json`);
  for (const v of bp.validators) {
    if (v.hash) console.log(`  ${v.title.padEnd(34)} hash=${v.hash}`);
  }
}
