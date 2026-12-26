import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import zlib from 'node:zlib';
import { WebSocket } from 'ws';
import { CdpServer } from '../src/cdp/cdp-server.js';
import { EventMapper } from '../src/cdp/event-mapper.js';
import { MAX_SESSIONS, MitmServer } from '../src/proxy/mitm-server.js';

// Real servers on this machine: a client, through the proxy, to an upstream API,
// with a WebSocket standing in for Chrome DevTools.

const JSON_BODY = '{"hello":"world"}';
const caDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-proxy-test-'));
let upstream: http.Server;
let mitm: MitmServer;
let cdp: CdpServer;
let devtools: WebSocket;
let proxyPort: number;
let cdpPort: number;
let nextId = 0;
const events: any[] = [];

/** A port nothing is using right now. */
async function freePort(): Promise<number> {
  const server = http.createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function request(url: string): Promise<{ status?: number; body: Buffer }> {
  const { host } = new URL(url);
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: proxyPort, path: url, headers: { host }, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}

async function waitFor<T>(find: () => T | undefined): Promise<T> {
  const deadline = Date.now() + 3000;
  for (;;) {
    const found = find();
    if (found !== undefined) return found;
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** The first event of this kind for the request to `url`. */
async function eventFor(method: string, url: string) {
  const sent = await waitFor(() =>
    events.find((e) => e.method === 'Network.requestWillBeSent' && e.params.request.url === url));
  const { requestId } = sent.params;
  return waitFor(() => events.find((e) => e.method === method && e.params.requestId === requestId));
}

async function command(method: string, params: object) {
  const id = ++nextId;
  devtools.send(JSON.stringify({ id, method, params }));
  return waitFor(() => events.find((e) => e.id === id));
}

const api = (route: string) => `http://127.0.0.1:${(upstream.address() as AddressInfo).port}${route}`;

before(async () => {
  upstream = http.createServer((req, res) => {
    if (req.url === '/missing') {
      res.writeHead(404).end('no such thing');
    } else if (req.url === '/gzip') {
      res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' });
      res.end(zlib.gzipSync(JSON_BODY));
    } else {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }).end(JSON_BODY);
    }
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => upstream.once('listening', resolve));

  proxyPort = await freePort();
  cdpPort = await freePort();
  mitm = new MitmServer(caDir);
  cdp = new CdpServer(cdpPort, (id) => mitm.getSession(id));
  new EventMapper(mitm, cdp);
  await mitm.start(proxyPort);
  await cdp.start();

  const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json() as any[];
  devtools = new WebSocket(targets[0].webSocketDebuggerUrl);
  devtools.on('message', (data) => events.push(JSON.parse(data.toString())));
  await new Promise((resolve) => devtools.once('open', resolve));
});

after(() => {
  devtools?.terminate();
  cdp?.stop();
  mitm?.stop();
  upstream?.close();
  fs.rmSync(caDir, { recursive: true, force: true });
});

test('shows a request and its response in DevTools', async () => {
  const res = await request(api('/plain'));
  assert.equal(res.body.toString(), JSON_BODY);

  const { response, requestId } = (await eventFor('Network.responseReceived', api('/plain'))).params;
  assert.equal(response.status, 200);
  assert.equal(response.mimeType, 'application/json');
  await eventFor('Network.loadingFinished', api('/plain'));

  const { result } = await command('Network.getResponseBody', { requestId });
  assert.equal(Buffer.from(result.body, 'base64').toString(), JSON_BODY);
});

test('decodes a compressed body for DevTools but not for the client', async () => {
  const res = await request(api('/gzip'));
  assert.deepEqual(res.body, zlib.gzipSync(JSON_BODY));

  const { requestId } = (await eventFor('Network.responseReceived', api('/gzip'))).params;
  const { result } = await command('Network.getResponseBody', { requestId });
  assert.equal(Buffer.from(result.body, 'base64').toString(), JSON_BODY);
});

test('passes on the real status text', async () => {
  await request(api('/missing'));
  const { response } = (await eventFor('Network.responseReceived', api('/missing'))).params;
  assert.equal(response.status, 404);
  assert.equal(response.statusText, 'Not Found');
});

test('marks a request as failed when the server is down', async () => {
  const url = `http://127.0.0.1:${await freePort()}/down`;
  await request(url);
  const { errorText } = (await eventFor('Network.loadingFailed', url)).params;
  assert.equal(errorText, 'ECONNREFUSED');
});

test('says so when a body is not available', async () => {
  const { error } = await command('Network.getResponseBody', { requestId: 'unknown' });
  assert.equal(error.message, 'Response body not available');
});

test('refuses to start on a port already in use', async () => {
  const taken = { code: 'EADDRINUSE' };
  await assert.rejects(new MitmServer(caDir).start(proxyPort), taken);
  await assert.rejects(new CdpServer(cdpPort, () => undefined).start(), taken);
});

test('forgets the oldest requests', async () => {
  await request(api('/oldest'));
  const { requestId } = (await eventFor('Network.loadingFinished', api('/oldest'))).params;
  assert.ok(mitm.getSession(requestId));
  for (let sent = 0; sent < MAX_SESSIONS; sent += 50) {
    await Promise.all(Array.from({ length: 50 }, () => request(api('/newer'))));
  }
  assert.equal(mitm.getSession(requestId), undefined);
});
