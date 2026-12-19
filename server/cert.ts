// Makes the certificates for https on the pool network, with no openssl and no
// internet: a competition "certificate authority" (installed once on each tablet)
// and a server certificate for the laptop's Wi-Fi address, signed by it.
// The authority lasts 10 years; the server certificate can be remade at any time
// (new IP address, or after a year) and the tablets keep trusting it.
//
// Why: browsers only keep the judge screen loadable offline (service worker) on https.

import { generateKeyPairSync, createPrivateKey, createPublicKey, sign, createHash, randomBytes, type KeyObject } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isIP } from "node:net";

// ---------- minimal DER encoder ----------
const len = (n: number) => n < 128 ? Buffer.from([n]) : (() => { const b: number[] = []; while (n) { b.unshift(n & 255); n >>= 8; } return Buffer.from([0x80 | b.length, ...b]); })();
const tlv = (tag: number, body: Buffer) => Buffer.concat([Buffer.from([tag]), len(body.length), body]);
const seq = (...xs: Buffer[]) => tlv(0x30, Buffer.concat(xs));
const set = (...xs: Buffer[]) => tlv(0x31, Buffer.concat(xs));
const int = (b: Buffer) => tlv(0x02, b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
const bool = (v: boolean) => tlv(0x01, Buffer.from([v ? 0xff : 0]));
const octets = (b: Buffer) => tlv(0x04, b);
const bits = (b: Buffer, unused = 0) => tlv(0x03, Buffer.concat([Buffer.from([unused]), b]));
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, "utf8"));
const ctx = (n: number, b: Buffer, constructed = true) => tlv((constructed ? 0xa0 : 0x80) | n, b);
function oid(s: string) {
  const p = s.split(".").map(Number);
  const out = [40 * p[0] + p[1]];
  for (const v of p.slice(2)) { const b = [v & 127]; let x = v >> 7; while (x) { b.unshift((x & 127) | 128); x >>= 7; } out.push(...b); }
  return tlv(0x06, Buffer.from(out));
}
function time(d: Date) { // UTCTime up to 2049, GeneralizedTime after
  const z = d.toISOString().replace(/[-:T]/g, "").slice(0, 14) + "Z";
  return d.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(z.slice(2))) : tlv(0x18, Buffer.from(z));
}
const name = (cn: string, org = "Artistic swimming scoring") => seq(set(seq(oid("2.5.4.10"), utf8(org))), set(seq(oid("2.5.4.3"), utf8(cn))));
const ext = (id: string, critical: boolean, value: Buffer) => seq(oid(id), ...(critical ? [bool(true)] : []), octets(value));
const ECDSA_SHA256 = seq(oid("1.2.840.10045.4.3.2"));

const spki = (k: KeyObject) => createPublicKey(k).export({ type: "spki", format: "der" }) as Buffer;
/** Key identifier: SHA-1 of the public key bits (RFC 5280 method 1). */
function keyId(k: KeyObject) {
  const der = spki(k);
  const bitString = der.subarray(der.length - 65); // uncompressed P-256 point
  return createHash("sha1").update(bitString).digest();
}

function certificate(o: { subject: string; issuer: string; subjectKey: KeyObject; issuerKey: KeyObject; days: number; ca: boolean; hosts?: string[] }) {
  const notBefore = new Date(Date.now() - 24 * 3600_000);
  const notAfter = new Date(Date.now() + o.days * 24 * 3600_000);
  const exts = [
    ext("2.5.29.19", true, seq(...(o.ca ? [bool(true), int(Buffer.from([0]))] : []))),          // basicConstraints
    ext("2.5.29.15", true, o.ca ? bits(Buffer.from([0x06]), 1) : bits(Buffer.from([0x80]), 7)),  // keyUsage: certSign+cRLSign | digitalSignature
    ext("2.5.29.14", false, octets(keyId(o.subjectKey))),                                        // subjectKeyIdentifier
    ...(o.ca ? [] : [
      ext("2.5.29.35", false, seq(ctx(0, keyId(o.issuerKey), false))),                          // authorityKeyIdentifier
      ext("2.5.29.37", false, seq(oid("1.3.6.1.5.5.7.3.1"))),                                    // extKeyUsage: serverAuth
      ext("2.5.29.17", false, seq(...o.hosts!.map((h) => isIP(h) === 4                          // subjectAltName
        ? ctx(7, Buffer.from(h.split(".").map(Number)), false)
        : ctx(2, Buffer.from(h, "ascii"), false)))),
    ]),
  ];
  const serial = randomBytes(16); serial[0] &= 0x7f;
  const tbs = seq(ctx(0, int(Buffer.from([2]))), int(serial), ECDSA_SHA256, name(o.issuer), seq(time(notBefore), time(notAfter)), name(o.subject), spki(o.subjectKey), ctx(3, seq(...exts)));
  return seq(tbs, ECDSA_SHA256, bits(sign("sha256", tbs, o.issuerKey)));
}

const pem = (label: string, der: Buffer) => `-----BEGIN ${label}-----\n${der.toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END ${label}-----\n`;
const newKey = () => generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;

export interface CertPaths { dir: string; caCert: string; caKey: string; cert: string; key: string }
export const certPaths = (dir: string): CertPaths => ({ dir, caCert: join(dir, "competition-ca.crt"), caKey: join(dir, "competition-ca.key"), cert: join(dir, "server.crt"), key: join(dir, "server.key") });

/** Make (or reuse) the authority, then make a fresh server certificate for these hosts. */
export function makeCerts(dir: string, hosts: string[]) {
  const p = certPaths(dir);
  mkdirSync(dir, { recursive: true });
  let caKey: KeyObject, madeCa = false;
  if (existsSync(p.caKey) && existsSync(p.caCert)) caKey = createPrivateKey(readFileSync(p.caKey));
  else {
    caKey = newKey(); madeCa = true;
    writeFileSync(p.caKey, caKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    writeFileSync(p.caCert, pem("CERTIFICATE", certificate({ subject: "Competition scoring CA", issuer: "Competition scoring CA", subjectKey: caKey, issuerKey: caKey, days: 3650, ca: true })));
  }
  const key = newKey();
  writeFileSync(p.key, key.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  // Browsers refuse server certificates valid for more than 398 days.
  writeFileSync(p.cert, pem("CERTIFICATE", certificate({ subject: hosts[0], issuer: "Competition scoring CA", subjectKey: key, issuerKey: caKey, days: 397, ca: false, hosts })));
  return { ...p, madeCa };
}
