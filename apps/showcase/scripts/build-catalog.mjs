// Writes lib/ideas/intelligo-catalog.json from the registry the installed
// @intelligo-dev/cli bundles, so the partner agent can only name pages and
// seams that exist in the framework version this app runs on.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

// The package exports no package.json, so it is read from where pnpm links it.
const cliDir = path.join(process.cwd(), "node_modules/@intelligo-dev/cli");
const read = (file) =>
  JSON.parse(readFileSync(path.join(cliDir, "templates", file), "utf8"));

const { items } = read("registry-items.json");
const requires = read("registry-requires.json");
const { version } = JSON.parse(
  readFileSync(path.join(cliDir, "package.json"), "utf8")
);

const catalog = {
  frameworkVersion: version,
  items: Object.entries(items).map(([name, item]) => ({
    name,
    title: item.title,
    description: item.description,
    requires: requires.items[name]?.items ?? [],
  })),
  seams: Object.entries(requires.seams ?? {}).map(([file, purpose]) => ({
    file,
    purpose,
  })),
};

const out = path.join(process.cwd(), "lib/ideas/intelligo-catalog.json");
writeFileSync(out, `${JSON.stringify(catalog, null, 2)}\n`);
console.log(
  `catalog: ${catalog.items.length} items, ${catalog.seams.length} seams (framework ${version})`
);
