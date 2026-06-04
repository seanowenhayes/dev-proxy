import { MitmServer } from "./proxy/mitm-server.ts";
import { CdpServer } from "./cdp/cdp-server.ts";
import { EventMapper } from "./cdp/event-mapper.ts";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

async function main() {
  const MITM_PORT = Number(process.env.MITM_PORT) || 8080;
  const CDP_PORT = Number(process.env.CDP_PORT) || 9222;

  // Use a stable global directory in the user's home directory so they only have to trust the CA once.
  // Backward compatibility: use local directory if it already exists.
  const localCaDir = path.join(process.cwd(), ".http-mitm-proxy");
  const sslCaDir = fs.existsSync(localCaDir)
    ? localCaDir
    : path.join(os.homedir(), ".dev-proxy");

  if (!fs.existsSync(sslCaDir)) {
    fs.mkdirSync(sslCaDir, { recursive: true });
  }
  console.log(`Using CA directory: ${sslCaDir}`);

  const mitmServer = new MitmServer(sslCaDir);
  const cdpServer = new CdpServer(
    CDP_PORT,
    (id: string) => mitmServer.getSession(id),
    () => mitmServer.getSessions(),
  );
  const _eventMapper = new EventMapper(mitmServer, cdpServer);

  console.log("Starting MITM Proxy components...");

  await Promise.all([
    mitmServer.start(MITM_PORT),
    cdpServer.start(),
  ]);

  // Copy the certificate to more recognizable and easily accessible names in the CA directory root
  const originalCaPath = path.join(sslCaDir, "certs", "ca.pem");
  const customPemPath = path.join(sslCaDir, "DevProxy-Root-CA.pem");
  const customCrtPath = path.join(sslCaDir, "DevProxy-Root-CA.crt");
  try {
    if (fs.existsSync(originalCaPath)) {
      fs.copyFileSync(originalCaPath, customPemPath);
      fs.copyFileSync(originalCaPath, customCrtPath);
    }
  } catch (err) {
    console.error("Failed to copy CA certificate to custom filenames:", err);
  }

  console.log("\nAll components started successfully!");
  console.log(`- MITM Proxy: 127.0.0.1:${MITM_PORT}`);
  console.log(`- CDP Server: 127.0.0.1:${CDP_PORT}`);
  console.log(`- Root CA Certificate: ${customPemPath} (or .crt)`);
  console.log("\nInstructions:");
  console.log("1. Trust the certificate by running: deno task trust-ca");
  console.log(
    `2. Configure your browser/system to use the HTTP/HTTPS proxy on 127.0.0.1:${MITM_PORT}.`,
  );
  console.log(
    `3. Open chrome://inspect and click "Configure..." to add 127.0.0.1:${CDP_PORT}.`,
  );
  console.log(
    '4. Click "inspect" on the MITM Proxy target under Remote Target.',
  );
}

main().catch((err) => {
  console.error("Failed to start proxy:", err);
  process.exit(1);
});
