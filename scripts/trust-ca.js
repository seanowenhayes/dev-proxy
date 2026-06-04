import { execSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const homedir = os.homedir();
const cwd = process.cwd();

// Find the CA certificate
const localPath = path.join(cwd, '.http-mitm-proxy', 'certs', 'ca.pem');
const globalPath = path.join(homedir, '.dev-proxy', 'DevProxy-Root-CA.pem');

let caPath = '';
if (fs.existsSync(localPath)) {
  caPath = localPath;
} else if (fs.existsSync(globalPath)) {
  caPath = globalPath;
} else {
  console.error('Error: CA certificate not found. Please start the proxy server first (deno task dev) to generate the certificate.');
  process.exit(1);
}

const platform = os.platform();

console.log(`Found CA certificate at: ${caPath}`);
console.log(`Detected platform: ${platform}`);

if (platform === 'darwin') {
  console.log('Attempting to automatically trust the certificate on macOS...');
  try {
    // We use .crt on macOS if available (since it is nicer, but .pem is the same file)
    let certToTrust = caPath;
    const globalCrt = path.join(homedir, '.dev-proxy', 'DevProxy-Root-CA.crt');
    if (fs.existsSync(globalCrt)) {
      certToTrust = globalCrt;
    }
    
    const command = `sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain "${certToTrust}"`;
    console.log(`Running: ${command}`);
    execSync(command, { stdio: 'inherit' });
    console.log('\nSuccess! The certificate has been trusted successfully.');
  } catch (error) {
    console.error('\nFailed to trust the certificate. Make sure you entered the correct password.');
    process.exit(1);
  }
} else if (platform === 'win32') {
  console.log('Attempting to automatically trust the certificate on Windows...');
  try {
    const command = `certutil -addstore -f "ROOT" "${caPath}"`;
    console.log(`Running (requires Administrator privileges): ${command}`);
    execSync(command, { stdio: 'inherit' });
    console.log('\nSuccess! The certificate has been trusted successfully.');
  } catch (error) {
    console.error('\nFailed to trust the certificate. Make sure you ran this command in an Elevated Command Prompt (Run as Administrator).');
    process.exit(1);
  }
} else {
  console.log('\nManual instructions for Linux:');
  console.log('For Debian/Ubuntu:');
  console.log(`  sudo cp "${caPath}" /usr/local/share/ca-certificates/dev-proxy.crt`);
  console.log('  sudo update-ca-certificates');
  console.log('\nFor CentOS/RHEL/Fedora:');
  console.log(`  sudo cp "${caPath}" /etc/pki/ca-trust/source/anchors/dev-proxy.crt`);
  console.log('  update-ca-trust');
}
