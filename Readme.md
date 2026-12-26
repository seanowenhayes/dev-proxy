# dev-proxy

[![ci](https://github.com/seanowenhayes/dev-proxy/actions/workflows/ci.yml/badge.svg)](https://github.com/seanowenhayes/dev-proxy/actions/workflows/ci.yml)
[![MIT licence](https://img.shields.io/badge/licence-MIT-green)](LICENSE)

See the HTTP and HTTPS traffic of any app in Chrome DevTools, even if the app is not a
browser: a backend service, a mobile app or a command-line tool. AI agents can read the
same traffic through an [MCP](https://modelcontextprotocol.io) server.

![Requests from curl in the Chrome DevTools Network panel, including a 404 and a refused connection](docs/network.png)

DevTools only records browser pages. dev-proxy sits between your app and the internet and
describes what it sees in the Chrome DevTools Protocol, so you get the Network panel you
already know instead of another interface to learn.

## How it works

```mermaid
flowchart LR
    APP[Your app] <--> PROXY[Proxy<br/>:8080]
    PROXY <--> API[Any server]
    PROXY -- request and<br/>response events --> CDP[DevTools Protocol<br/>server :9222]
    CDP <--> DT[Chrome DevTools]
    CDP <--> MCP[MCP server] <--> AI[AI agent]
```

- **Proxy** (`src/proxy`): decrypts HTTPS with a certificate authority created on your
  machine, and passes every byte on unchanged.
- **DevTools server** (`src/cdp`): turns each request, response and failure into the
  `Network.*` events DevTools expects, and decodes gzip, Brotli, zstd and deflate bodies.
- **MCP server** (`src/mcp`): connects to the same endpoint as DevTools and lets an agent
  list, read and clear requests.

Both ports only listen on `127.0.0.1`.

## Quick start

You need Node.js 22.15 or later.

```bash
git clone https://github.com/seanowenhayes/dev-proxy.git
cd dev-proxy
npm install
npm run build
npm start
```

Send something through it. This trusts the certificate for one command only:

```bash
curl -x http://127.0.0.1:8080 --cacert ~/.dev-proxy/DevProxy-Root-CA.pem https://api.github.com
```

To watch in DevTools:

1. Open `chrome://inspect` in Chrome, Edge or Brave.
2. Click **Configure...** and add `127.0.0.1:9222`.
3. Under **Remote Target**, find **MITM Proxy**, click **inspect** and open **Network**.

![A gzipped JSON response, decoded in the Preview tab](docs/preview.png)

### Other apps

Set the app's or system's HTTP and HTTPS proxy to `127.0.0.1:8080`. For HTTPS, the app
must also trust the certificate. On macOS and Windows this trusts it for the whole system,
and on Linux it prints the commands to run:

```bash
npm run trust-ca
```

> **Only do this on a development machine.** Anyone who gets the private key in
> `~/.dev-proxy/keys` could read your HTTPS traffic. When you no longer need it, remove the
> certificate from your system's trusted certificates and delete `~/.dev-proxy`.

## Use it from an AI agent

With the proxy running, register the MCP server. For Claude Code:

```bash
claude mcp add dev-proxy -- node /path/to/dev-proxy/dist/mcp/server.js
```

For Claude Desktop, Cursor and most other clients, add this to the MCP settings:

```json
{
  "mcpServers": {
    "dev-proxy": {
      "command": "node",
      "args": ["/path/to/dev-proxy/dist/mcp/server.js"]
    }
  }
}
```

| Tool | What it does |
|---|---|
| `list_traffic` | lists recent requests, filtered by URL or method |
| `get_traffic_detail` | shows one request's headers and decoded response body |
| `clear_traffic` | forgets the requests seen so far |

The agent sees everything the proxy does, including cookies and tokens in headers.

## Limits

- Request bodies are passed on but not shown yet.
- DevTools and the MCP server only see requests made after they connect.
- The last 1,000 requests are kept, in memory only.

## Development

```bash
npm run dev         # restart on changes
npm test            # sends real requests through the proxy, all on this machine
npm run typecheck
```

## Credits

This began as a fork of Zachary Iles's
[cdp-proxy-interceptor](https://github.com/zackiles/cdp-proxy-interceptor), a proxy for the
DevTools Protocol itself. It has since been rewritten to do a different job, and the early
history is his. HTTPS interception uses
[http-mitm-proxy](https://github.com/joeferner/node-http-mitm-proxy).

[MIT licence](LICENSE)
