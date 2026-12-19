// Start the scoring server on the laptop.
//   node server/main.ts [--port 8080] [--data ./data] [--seed-nag2026] [--with-marks]
import { networkInterfaces } from "node:os";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { Store } from "./store.ts";
import { createApp } from "./app.ts";
import { seedNag2026 } from "./seed.ts";

const args = process.argv.slice(2);
const opt = (name: string, dflt: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const port = Number(opt("--port", process.env.PORT ?? "8080"));
const dataDir = resolve(opt("--data", "data"));

const fresh = !existsSync(join(dataDir, "state.json"));
const store = new Store(dataDir);
if (args.includes("--seed-nag2026")) {
  if (!fresh && !args.includes("--force")) {
    console.error(`${dataDir} already has a competition. Add --force to replace it, or use another --data folder.`);
    process.exit(1);
  }
  seedNag2026(store, { withMarks: args.includes("--with-marks") });
}

createApp(store).listen(port, "0.0.0.0", () => {
  const ips = Object.values(networkInterfaces()).flat().filter((n) => n && n.family === "IPv4" && !n.internal).map((n) => n!.address);
  console.log(`Scoring server running. Data folder: ${dataDir}`);
  for (const host of ["localhost", ...ips]) console.log(`  http://${host}:${port}/`);
  console.log(`Judge tablets: /judge   Chief recorder: /recorder   Live results: /live`);
  console.log(`Judge PIN ${store.state.judgePin}, recorder PIN ${store.state.recorderPin} (change in ${join(dataDir, "state.json")})`);
});
