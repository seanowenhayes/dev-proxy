# dev-proxy

A Deno-based HTTP/HTTPS Man-in-the-Middle (MITM) proxy server that streams intercepted traffic to Chrome DevTools Protocol (CDP) client endpoints. This allows you to inspect real-time backend/API HTTP/HTTPS traffic of your application using Chrome's native DevTools frontend!

## Project Overview

This project intercepts network calls flowing from a client (e.g., your browser or application under development) via a proxy, and maps HTTP/HTTPS requests/responses into CDP Network domain events (`Network.requestWillBeSent`, `Network.responseReceived`, etc.). 

By exposing a Chrome DevTools compatible target endpoint, you can use the standard Chrome DevTools Inspector interface (specifically `chrome://inspect`) to view, inspect, filter, and analyze the intercepted traffic.

## Architecture

### High-Level Flow

```
┌───────────────────────────────────────┐
│ Chrome DevTools (chrome://inspect)    │
└───────────────────┬───────────────────┘
                    │ CDP (WebSocket)
                    ▼
┌───────────────────────────────────────┐
│ CDP Server (Port 9222)                │
│ - Translates HTTP events to CDP       │
│ - Serves /json metadata endpoints     │
└───────────────────▲───────────────────┘
                    │ Events (Request/Response)
┌───────────────────┴───────────────────┐
│ MITM Proxy (Port 8080)                │
│ - Intercepts HTTP/HTTPS traffic       │
│ - Uses http-mitm-proxy library        │
└───────────────────────────────────────┘
```

### Folder Structure

```
dev-proxy/
├── src/                          # TypeScript source files
│   ├── main.ts                   # Entry point (initializes all servers)
│   ├── types.ts                  # Shared TypeScript interfaces
│   ├── proxy/
│   │   └── mitm-server.ts        # HTTPS MITM Proxy Server using http-mitm-proxy
│   └── cdp/
│       ├── cdp-server.ts         # WebSocket/HTTP server for DevTools Protocol
│       └── event-mapper.ts       # Maps proxy events to CDP Network events
├── scripts/
│   └── trust-ca.js               # Script to automate trusting the CA certificate
├── package.json                  # Scripts & dependencies
├── tsconfig.json                 # TypeScript compiler configuration
└── Readme.md                     # Project documentation

~/.dev-proxy/                     # Globally stored SSL CA certificate & keys
```

### Key Components

1. **MitmServer (MITM Proxy)**
   - Listens on port `8080` (binds to `127.0.0.1`).
   - Acts as an HTTP/HTTPS Man-in-the-Middle proxy using the `http-mitm-proxy` package.
   - Automatically generates a custom CA certificate and signs on-the-fly certificates to decrypt SSL/TLS traffic.
   - Emits `request` and `response` events with complete payload data.

2. **CdpServer (Chrome DevTools Protocol Server)**
   - Listens on port `9222` (binds to `127.0.0.1`).
   - Implements a subset of the Chrome DevTools Protocol, specifically `/json/list` and `/json/version` HTTP endpoints.
   - Accepts WebSocket connections from Chrome DevTools and maps `Network.getResponseBody` requests to retrieve raw HTTP response bodies.

3. **EventMapper**
   - Connects `MitmServer` events to `CdpServer`.
   - Formats proxy traffic into CDP Network domain events (`Network.requestWillBeSent`, `Network.responseReceived`, and `Network.loadingFinished`) and broadcasts them to all connected DevTools instances.

---

## Quick Start

### 1. Install Deno

Ensure you have [Deno](https://deno.com) 2.0+ installed on your system.

### 2. Start the Proxy Server

To run the proxy in development mode (watches for changes and auto-restarts):

```bash
deno task dev
```

Or to run in production mode:

```bash
deno task start
```

Once started, the console will output:
- **MITM Proxy**: `127.0.0.1:8080` (or configured port)
- **CDP Server**: `127.0.0.1:9222` (or configured port)
- **Root CA Certificate**: `~/.dev-proxy/DevProxy-Root-CA.pem`

---

## Setup & Configuration

To intercept HTTPS traffic, you must configure your operating system or browser to trust the proxy's CA certificate and route traffic through the proxy.

### 1. Trust the CA Certificate
You can automatically import and trust the generated certificate on macOS or Windows using the helper task:

```bash
deno task trust-ca
```

*Note: On macOS, this runs a `sudo security` command and will prompt for your system password. On Windows, run the command in an Elevated Command Prompt (Run as Administrator).*

### 2. Configure System/Browser Proxy
Configure your client application or system network proxy to:
- **Protocol**: HTTP / HTTPS
- **Host**: `127.0.0.1`
- **Port**: `8080`

### 3. Open Chrome DevTools Inspector
1. Open a Chromium-based browser (Chrome, Edge, Brave).
2. Navigate to `chrome://inspect`.
3. Click **Configure...** next to "Discover network targets".
4. Add `127.0.0.1:9222`.
5. Under **Remote Target**, find the **"MITM Proxy"** target and click **inspect**.
6. Switch to the **Network** tab in the newly opened DevTools window.
7. Send some traffic through the proxy (port `8080`) to see it recorded in real time!

---

## Model Context Protocol (MCP) Integration

This project includes a companion MCP server that exposes tools to let AI agents (like Claude Desktop, Cursor, Claude Code, or Antigravity) inspect and analyze network traffic flowing through the proxy in real-time.

### Tools Exposed to Agents

- `list_traffic`: Query a summary list of intercepted requests (with optional limit, URL search filters, and HTTP method filters).
- `get_traffic_detail`: Inspect detailed request/response headers and the response body (automatically decodes base64 text/JSON payloads to UTF-8 for easy reading).
- `clear_traffic`: Clear the current captured traffic cache.

---

### Setup Instructions

To configure the MCP server, register it in your agent settings using the Deno run command directly (no manual build/compile step is required):

#### 1. Claude Desktop
Add the following to your `claude_desktop_config.json` (located at `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS):

```json
{
  "mcpServers": {
    "dev-proxy": {
      "command": "deno",
      "args": ["run", "-A", "<path-to-dev-proxy-repo>/src/mcp/server.ts"]
    }
  }
}
```

#### 2. Cursor
1. Open Cursor Settings -> **Features** -> **MCP**.
2. Click **+ Add New MCP Server**.
3. Fill out the details:
   - **Name**: `dev-proxy`
   - **Type**: `stdio`
   - **Command**: `deno run -A <path-to-dev-proxy-repo>/src/mcp/server.ts`

#### 3. Claude Code
Run the following command in your terminal to register the server:
```bash
claude mcp add dev-proxy deno run -A <path-to-dev-proxy-repo>/src/mcp/server.ts
```

#### 4. Antigravity / Gemini IDE
Add the following config to your `mcp_config.json` inside your App Data directory:
```json
{
  "mcpServers": {
    "dev-proxy": {
      "command": "deno",
      "args": ["run", "-A", "<path-to-dev-proxy-repo>/src/mcp/server.ts"]
    }
  }
}
```

---

## Architecture Rationale

- **Deno + http-mitm-proxy**: Utilizing Deno gives us native TypeScript execution, built-in task running, and access to npm packages (like http-mitm-proxy) via Deno's npm specifiers.
- **CDP Integration**: By mapping traffic to the native Chrome DevTools Protocol, we completely bypass the need to build a custom, complex UI for log analysis. We leverage Chrome's built-in, highly optimized DevTools frontend for searching, filtering, and inspecting headers/payloads.
- **TypeScript**: Ensures type safety and cleaner structure for routing events between the proxy listener and WebSocket broadcasts.

## Future Enhancements

- Support for request and response modification/blocking (mocking API responses).
- Direct HAR file export support.
- Configurable rules to ignore specific domains or hosts to reduce noise.
- Automated system proxy configuration utility helper script.
