// FILE: i18n-check.ts
// Purpose: Fail when the committed GT catalogs drift from the source: a string wrapped for
//          translation is missing, a removed one is still listed, or a locale lacks a key.
// Layer: CI check (offline, no GT account)

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

type Catalog = Record<string, unknown>;

const APPS = ["apps/web"];
const root = resolve(import.meta.dirname, "..");
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const missingFrom = (from: Catalog, catalog: Catalog) =>
  Object.keys(from).filter((key) => !Object.hasOwn(catalog, key));
const problems: string[] = [];

for (const app of APPS) {
  const appDir = join(root, app);
  const config = readJson(join(appDir, "gt.config.json"));
  const catalogDir = join(appDir, dirname(config.files.gt.output));
  const source: Catalog = readJson(join(catalogDir, `${config.defaultLocale}.json`));

  // The same scan as `bun run i18n:generate`, writing only the source catalog to a temp dir.
  const tmp = mkdtempSync(join(tmpdir(), "moss-i18n-check-"));
  try {
    const tmpConfig = join(tmp, "gt.config.json");
    writeFileSync(
      tmpConfig,
      JSON.stringify({ ...config, locales: [], files: { gt: { output: `${tmp}/[locale].json` } } }),
    );
    const gt = spawnSync(
      process.execPath,
      ["node_modules/gt/bin/main.js", "generate", "--config", tmpConfig],
      { cwd: appDir, encoding: "utf8" },
    );
    if (gt.status !== 0) {
      problems.push(`${app}: gt generate failed\n${gt.stdout}${gt.stderr}`);
      continue;
    }
    const generated: Catalog = readJson(join(tmp, `${config.defaultLocale}.json`));
    for (const [key, text] of Object.entries(generated)) {
      if (!Object.hasOwn(source, key)) {
        problems.push(`${app}: ${key} ${JSON.stringify(text)} is missing from en.json`);
      } else if (JSON.stringify(source[key]) !== JSON.stringify(text)) {
        problems.push(
          `${app}: en.json has ${key} ${JSON.stringify(source[key])}, the source says ${JSON.stringify(text)}`,
        );
      }
    }
    for (const key of missingFrom(source, generated)) {
      problems.push(`${app}: ${key} ${JSON.stringify(source[key])} in en.json is stale`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  for (const locale of config.locales) {
    const catalog: Catalog = readJson(join(catalogDir, `${locale}.json`));
    for (const key of missingFrom(source, catalog)) {
      problems.push(`${app}: ${locale}.json is missing ${key} ${JSON.stringify(source[key])}`);
    }
    for (const key of missingFrom(catalog, source)) {
      problems.push(`${app}: ${locale}.json has ${key}, which en.json lacks`);
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  console.error(
    "\nRun `bun run i18n:generate` in the app, then translate every new key in each locale catalog.",
  );
  process.exitCode = 1;
} else {
  console.log(`i18n catalogs match the source in ${APPS.join(", ")}.`);
}
