import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:https";
import type { AddressInfo } from "node:net";
import { makeCerts } from "../server/cert.ts";
import { Store } from "../server/store.ts";
import { createApp, createSetupApp } from "../server/app.ts";

const get = (url: string, ca?: Buffer) => new Promise<{ status: number; body: string }>((resolve, reject) => {
  const req = request(url, { ca }, (res) => { let b = ""; res.on("data", (c) => b += c); res.on("end", () => resolve({ status: res.statusCode!, body: b })); });
  req.on("error", reject); req.end();
});

test("https with the competition certificate: tablets that trust the CA connect, others are refused", async () => {
  const dir = mkdtempSync(join(tmpdir(), "as-certs-"));
  try {
    const p = makeCerts(join(dir, "certs"), ["127.0.0.1", "localhost"]);
    const ca = readFileSync(p.caCert);
    const server = createApp(new Store(join(dir, "data")), { tls: { cert: readFileSync(p.cert), key: readFileSync(p.key) }, caCert: ca });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    const ok = await get(`https://127.0.0.1:${port}/api/health`, ca);
    assert.equal(ok.status, 200);
    assert.equal(JSON.parse(ok.body).ok, true);
    await assert.rejects(get(`https://127.0.0.1:${port}/api/health`), /self[- ]signed|unable to verify|certificate/i);

    // Remaking the server certificate keeps the same authority, so tablets still trust it.
    const again = makeCerts(join(dir, "certs"), ["127.0.0.1"]);
    assert.equal(again.madeCa, false);
    assert.deepEqual(readFileSync(again.caCert), ca);

    // Plain-http setup server hands out the CA and redirects everything else to https.
    const setup = createSetupApp(port, ca);
    await new Promise<void>((r) => setup.listen(0, "127.0.0.1", r));
    const sport = (setup.address() as AddressInfo).port;
    const dl = await fetch(`http://127.0.0.1:${sport}/competition-ca.crt`);
    assert.equal(dl.headers.get("content-type"), "application/x-x509-ca-cert");
    assert.equal(await dl.text(), ca.toString());
    const redirect = await fetch(`http://127.0.0.1:${sport}/judge`, { redirect: "manual" });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get("location"), `https://127.0.0.1:${port}/judge`);
    server.close(); setup.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
