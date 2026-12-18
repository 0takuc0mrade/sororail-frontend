// #590 — Published packages must not depend on local paths or workspace links.
// Runs on `prepack`, so `pnpm pack` and `pnpm publish` fail before a broken
// manifest leaves the machine.
import { readFileSync } from "node:fs";

const pkg = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);
const LOCAL = /^(file:|link:|workspace:|portal:)/;
const offenders = ["dependencies", "optionalDependencies", "peerDependencies"]
  .flatMap((field) =>
    Object.entries(pkg[field] ?? {})
      .filter(([, spec]) => LOCAL.test(String(spec)))
      .map(([name, spec]) => `${field}: ${name}@${spec}`),
  );

if (offenders.length > 0) {
  console.error(
    `Published manifest has local dependencies:\n  ${offenders.join("\n  ")}`,
  );
  process.exit(1);
}
console.log("No local (file:, link:, workspace:, portal:) dependencies.");
