import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { WebSocket } from "ws";
import { Buffer } from "node:buffer";

interface RequestData {
  id: string;
  method: string;
  url: string;
  headers: Record<string, any>;
  startTime: number;
}

interface ResponseData {
  id: string;
  status: number;
  headers: Record<string, any>;
  endTime: number;
}

interface CapturedSession {
  id: string;
  request: RequestData;
  response?: ResponseData;
}

const MAX_TRAFFIC_ITEMS = 1000;
const traffic: CapturedSession[] = [];
const responseBodies = new Map<string, { body: string; base64Encoded: boolean }>();

// WebSocket connection state
let ws: WebSocket | null = null;
let wsMessageId = 0;
const pendingRequests = new Map<number, (response: any) => void>();
let isConnecting = false;

// Initialize the MCP server
const server = new McpServer({
  name: "dev-proxy-traffic",
  version: "1.0.0",
});

// Helper to decode response bodies for agent consumption
function decodeBody(body: string, base64Encoded: boolean, contentType?: string): string {
  if (!base64Encoded) return body;
  try {
    const buffer = Buffer.from(body, "base64");
    
    // Check if it's text-like content type or simple heuristics
    const mime = contentType ? contentType.toLowerCase() : "";
    const isText = 
      mime.includes("json") || 
      mime.includes("text") || 
      mime.includes("xml") || 
      mime.includes("javascript") || 
      mime.includes("html") ||
      buffer.slice(0, 100).every(b => (b >= 9 && b <= 13) || (b >= 32 && b <= 126));

    if (isText) {
      return buffer.toString("utf8");
    }
    
    return `[Binary Payload - size: ${buffer.length} bytes]`;
  } catch (err) {
    return `[Failed to decode payload: ${(err as Error).message}]`;
  }
}

// Reconnection loop for CDP Server
async function connectToCdp() {
  if (isConnecting || (ws && ws.readyState === WebSocket.OPEN)) return;
  isConnecting = true;

  try {
    const listResponse = await fetch("http://127.0.0.1:9222/json/list");
    if (!listResponse.ok) {
      throw new Error(`CDP server returned status ${listResponse.status}`);
    }
    
    const targets = await listResponse.json() as any[];
    const proxyTarget = targets.find(t => t.title === "MITM Proxy" || t.description === "MITM Proxy Session");
    
    if (!proxyTarget || !proxyTarget.webSocketDebuggerUrl) {
      throw new Error("Could not find MITM Proxy target in CDP target list");
    }

    const wsUrl = proxyTarget.webSocketDebuggerUrl;
    ws = new WebSocket(wsUrl);

    ws.on("open", () => {
      console.error("[MCP-Proxy] Connected to CDP WebSocket on port 9222");
      // Enable Network tracking
      ws?.send(JSON.stringify({
        id: ++wsMessageId,
        method: "Network.enable",
        params: {}
      }));
    });

    ws.on("message", (data) => {
      try {
        const msg = JSON.parse(data.toString());
        
        // Handle responses to our commands
        if (msg.id && pendingRequests.has(msg.id)) {
          const resolve = pendingRequests.get(msg.id);
          if (resolve) {
            resolve(msg);
            pendingRequests.delete(msg.id);
          }
          return;
        }

        // Handle network events
        const { method, params } = msg;
        if (method === "Network.requestWillBeSent") {
          const session: CapturedSession = {
            id: params.requestId,
            request: {
              id: params.requestId,
              method: params.request.method,
              url: params.request.url,
              headers: params.request.headers,
              startTime: params.timestamp * 1000
            }
          };
          
          traffic.push(session);
          if (traffic.length > MAX_TRAFFIC_ITEMS) {
            const evicted = traffic.shift();
            if (evicted) {
              responseBodies.delete(evicted.id);
            }
          }
        } else if (method === "Network.responseReceived") {
          const session = traffic.find(s => s.id === params.requestId);
          if (session) {
            session.response = {
              id: params.requestId,
              status: params.response.status,
              headers: params.response.headers,
              endTime: params.timestamp * 1000
            };
          }
        }
      } catch (err) {
        console.error("[MCP-Proxy] Error processing CDP message:", err);
      }
    });

    ws.on("close", () => {
      console.error("[MCP-Proxy] CDP WebSocket connection closed");
      ws = null;
      pendingRequests.clear();
    });

    ws.on("error", (err) => {
      console.error("[MCP-Proxy] CDP WebSocket error:", err);
    });

  } catch (err) {
    // Fail silently in reconnect loop
    ws = null;
  } finally {
    isConnecting = false;
  }
}

// Start polling for connection
setInterval(connectToCdp, 3000);
connectToCdp();

function getResponseBodyFromCdp(requestId: string): Promise<{ body: string; base64Encoded: boolean }> {
  return new Promise((resolve, reject) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return reject(new Error("CDP WebSocket server is offline"));
    }
    const msgId = ++wsMessageId;
    const timeout = setTimeout(() => {
      pendingRequests.delete(msgId);
      reject(new Error("Timeout waiting for response body from CDP"));
    }, 5000);

    pendingRequests.set(msgId, (msg) => {
      clearTimeout(timeout);
      if (msg.error) {
        reject(new Error(msg.error.message || "Failed to retrieve body"));
      } else {
        resolve(msg.result);
      }
    });

    ws.send(JSON.stringify({
      id: msgId,
      method: "Network.getResponseBody",
      params: { requestId }
    }));
  });
}

// 1. Tool: List captured traffic
server.tool(
  "list_traffic",
  "List intercepted HTTP/HTTPS proxy request summaries. Results can be filtered by URL search queries or HTTP methods.",
  {
    limit: z.number().optional().default(50).describe("Maximum number of requests to return"),
    filter: z.string().optional().describe("Substring filter to match against request URLs (case-insensitive)"),
    method: z.string().optional().describe("HTTP method filter (e.g., GET, POST, matches case-insensitively)")
  },
  async ({ limit, filter, method }) => {
    let filtered = [...traffic];

    if (filter) {
      const query = filter.toLowerCase();
      filtered = filtered.filter(s => s.request.url.toLowerCase().includes(query));
    }

    if (method) {
      const query = method.toUpperCase();
      filtered = filtered.filter(s => s.request.method.toUpperCase() === query);
    }

    // Sort by startTime descending
    filtered.sort((a, b) => b.request.startTime - a.request.startTime);

    const sliced = filtered.slice(0, limit);

    const textList = sliced.map(s => {
      const duration = s.response ? `${Math.round(s.response.endTime - s.request.startTime)}ms` : "pending";
      const status = s.response ? s.response.status : "pending";
      return `[ID: ${s.id}] ${s.request.method} ${s.request.url} | Status: ${status} | Time: ${duration}`;
    }).join("\n");

    return {
      content: [{ 
        type: "text", 
        text: traffic.length === 0 
          ? "No traffic captured yet. Make sure the proxy is running and routing traffic." 
          : (textList || "No traffic matched your filters.")
      }],
    };
  }
);

// 2. Tool: Get detailed headers and body for a request
server.tool(
  "get_traffic_detail",
  "Retrieve detailed headers, metadata, and body payload (decoded for text/json/html) for a specific request by its ID.",
  {
    requestId: z.string().describe("The ID of the request to inspect (retrieved from list_traffic)")
  },
  async ({ requestId }) => {
    const session = traffic.find(s => s.id === requestId);
    if (!session) {
      return {
        content: [{ type: "text", text: `Request ID "${requestId}" not found in cache.` }]
      };
    }

    let bodyText = "[No response body captured/available]";
    if (session.response) {
      if (responseBodies.has(requestId)) {
        const cached = responseBodies.get(requestId)!;
        bodyText = decodeBody(cached.body, cached.base64Encoded, session.response.headers["content-type"]);
      } else {
        try {
          const result = await getResponseBodyFromCdp(requestId);
          responseBodies.set(requestId, result);
          bodyText = decodeBody(result.body, result.base64Encoded, session.response.headers["content-type"]);
        } catch (err) {
          bodyText = `[Failed to retrieve response body: ${(err as Error).message}]`;
        }
      }
    }

    const duration = session.response 
      ? `${Math.round(session.response.endTime - session.request.startTime)}ms` 
      : "pending";

    const detailText = [
      `=== Request Metadata ===`,
      `ID: ${session.id}`,
      `URL: ${session.request.url}`,
      `Method: ${session.request.method}`,
      `Start Time: ${new Date(session.request.startTime).toISOString()}`,
      `Duration: ${duration}`,
      ``,
      `=== Request Headers ===`,
      JSON.stringify(session.request.headers, null, 2),
      ``,
      `=== Response Metadata ===`,
      session.response 
        ? `Status: ${session.response.status}\nEnd Time: ${new Date(session.response.endTime).toISOString()}` 
        : `Status: Pending/In-Flight`,
      ``,
      `=== Response Headers ===`,
      session.response ? JSON.stringify(session.response.headers, null, 2) : "{}",
      ``,
      `=== Response Body ===`,
      bodyText
    ].join("\n");

    return {
      content: [{ type: "text", text: detailText }]
    };
  }
);

// 3. Tool: Clear captured traffic
server.tool(
  "clear_traffic",
  "Clear the current in-memory traffic cache in the MCP server.",
  {},
  async () => {
    traffic.length = 0;
    responseBodies.clear();
    pendingRequests.clear();
    return {
      content: [{ type: "text", text: "Successfully cleared all captured traffic from the cache." }]
    };
  }
);

// Start the stdio transport connection
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[MCP-Proxy] Stdio MCP Server running...");
}

main().catch((err) => {
  console.error("[MCP-Proxy] Fatal error starting MCP server:", err);
  process.exit(1);
});
