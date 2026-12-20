import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const standaloneSrc = path.join(root, ".next", "standalone");
const staticSrc = path.join(root, ".next", "static");
const publicSrc = path.join(root, "public");
const dest = path.join(root, "standalone-bundle");

if (!fs.existsSync(standaloneSrc)) {
  console.error("Error: .next/standalone not found. Run `npm run build` first.");
  process.exit(1);
}

// Dev/source files and unused native image optimizer binaries that are never
// needed by the compiled Next.js standalone runtime.
const excludedRootEntries = new Set([
  "data",
  "dist",
  "standalone-bundle",
  "build-resources",
  "docs",
  "electron",
  "extensions",
  "src",
  "scripts",
  "package-lock.json",
  "README.md",
  "DISTRIBUTION_GUIDE.md",
  "FLOW_ARCHITECTURE.md",
  "AGENTS.md",
  "eslint.config.mjs",
  "tsconfig.json",
  "next.config.ts",
  "next-env.d.ts",
  ".env.local",
  ".env.local.example",
  ".git",
  ".github",
]);

const excludedNodeModules = new Set(["sharp", "@img"]);

function shouldCopyStandalone(src) {
  const rel = path.relative(standaloneSrc, src);
  if (!rel) return true;
  const parts = rel.split(path.sep);
  if (excludedRootEntries.has(parts[0])) return false;
  if (parts[0] === "node_modules" && parts.length >= 2 && excludedNodeModules.has(parts[1])) {
    return false;
  }
  if (src.endsWith(".map")) return false;
  return true;
}

function getDirStats(dir) {
  let bytes = 0;
  let files = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        files += 1;
        bytes += fs.statSync(full).size;
      }
    }
  }
  return { bytes, files };
}

fs.rmSync(dest, { recursive: true, force: true });
fs.mkdirSync(dest, { recursive: true });

// Copy pruned standalone server output
fs.cpSync(standaloneSrc, dest, { recursive: true, filter: shouldCopyStandalone });

// Ensure .next/static is inside standalone-bundle/.next/static (without sourcemaps)
const staticDest = path.join(dest, ".next", "static");
fs.mkdirSync(path.dirname(staticDest), { recursive: true });
fs.cpSync(staticSrc, staticDest, {
  recursive: true,
  filter: (src) => !src.endsWith(".map"),
});

// Copy public assets
const publicDest = path.join(dest, "public");
fs.cpSync(publicSrc, publicDest, { recursive: true });

// Defense-in-depth cleanup of any personal data, env files, or unused binaries
for (const rel of [
  "data",
  "dist",
  "standalone-bundle",
  ".env.local",
  path.join("node_modules", "sharp"),
  path.join("node_modules", "@img"),
]) {
  fs.rmSync(path.join(dest, rel), { recursive: true, force: true });
}

const stats = getDirStats(dest);
const mb = (stats.bytes / (1024 * 1024)).toFixed(2);
console.log(`Prepared Electron standalone bundle at: ${dest} (${mb} MB, ${stats.files} files)`);
