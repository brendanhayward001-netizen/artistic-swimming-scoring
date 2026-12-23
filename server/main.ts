// Start the scoring server on the laptop.
//   node server/main.ts [--port 8080] [--data ./data] [--certs ./certs] [--seed-nag2026 [--with-marks] [--force]]
//   node server/main.ts --make-cert [192.168.50.10 ...]     make https certificates (see README)
//
// With certificates in ./certs the server runs https on --https-port (default 8443)
// and keeps plain http on --port for tablet setup (/tablet-setup) and redirects.
import { networkInterfaces, hostname } from "node:os";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Store } from "./store.ts";
import { createApp, createSetupApp } from "./app.ts";
import { seedNag2026, seedNag2026Routines } from "./seed.ts";
import { certPaths, makeCerts } from "./cert.ts";

const args = process.argv.slice(2);
const opt = (name: string, dflt: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const port = Number(opt("--port", process.env.PORT ?? "8080"));
const httpsPort = Number(opt("--https-port", "8443"));
const dataDir = resolve(opt("--data", "data"));
const certDir = resolve(opt("--certs", "certs"));
const lanIps = () => Object.values(networkInterfaces()).flat().filter((n) => n && n.family === "IPv4" && !n.internal).map((n) => n!.address);

if (args.includes("--make-cert")) {
  const given = args.slice(args.indexOf("--make-cert") + 1).filter((a) => !a.startsWith("--"));
  const hosts = [...new Set([...(given.length ? given : lanIps()), "localhost", "127.0.0.1", hostname().toLowerCase()])];
  const r = makeCerts(certDir, hosts);
  console.log(`Server certificate for ${hosts.join(", ")} written to ${r.cert}`);
  console.log(r.madeCa
    ? `New competition certificate authority: ${r.caCert}\nInstall it once on every tablet (open http://<laptop>:${port}/tablet-setup on the tablet).`
    : `Signed by the existing competition authority (${r.caCert}); tablets that already trust it need nothing.`);
  console.log(`Keep ${r.caKey} private: anyone with it can impersonate the server to the tablets.`);
  process.exit(0);
}

const fresh = !existsSync(join(dataDir, "state.json"));
const store = new Store(dataDir);
if (args.includes("--seed-nag2026")) {
  if (!fresh && !args.includes("--force")) {
    console.error(`${dataDir} already has a competition. Add --force to replace it, or use another --data folder.`);
    process.exit(1);
  }
  seedNag2026(store, { withMarks: args.includes("--with-marks") });
  seedNag2026Routines(store, { withMarks: args.includes("--with-marks") });
}

const cp = certPaths(certDir);
const https = existsSync(cp.cert) && existsSync(cp.key) && existsSync(cp.caCert);
const hosts = ["localhost", ...lanIps()];

if (https) {
  const caCert = readFileSync(cp.caCert);
  createApp(store, { tls: { cert: readFileSync(cp.cert), key: readFileSync(cp.key) }, caCert }).listen(httpsPort, "0.0.0.0", () => {
    createSetupApp(httpsPort, caCert).listen(port, "0.0.0.0", () => {
      console.log(`Scoring server running (https). Data folder: ${dataDir}`);
      for (const h of hosts) console.log(`  https://${h}:${httpsPort}/`);
      console.log(`New tablet? Open http://<laptop address>:${port}/tablet-setup on it first.`);
      footer();
    });
  });
} else {
  createApp(store).listen(port, "0.0.0.0", () => {
    console.log(`Scoring server running (http; run --make-cert for https). Data folder: ${dataDir}`);
    for (const h of hosts) console.log(`  http://${h}:${port}/`);
    footer();
  });
}

function footer() {
  console.log(`Judge tablets: /judge   Chief recorder: /recorder   Live results: /live`);
  console.log(`Recorder PIN ${store.state.recorderPin} (change in ${join(dataDir, "state.json")}). Each judge's own PIN is on the recorder screen.`);
}
