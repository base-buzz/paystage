/**
 * The console's production dependency tree carries `ws` only through viem's WebSocket transport
 * (`viem` → `isows` → `ws`). The #930 override pins that copy to a patched ws, so this test proves the
 * transport still speaks JSON-RPC over a real socket after the pin — a version number in the lockfile
 * is not evidence that the protocol works.
 *
 * It also fails if `ws` disappears from the tree: isows imports the module by name, so a missing or
 * broken copy fails the import before any assertion runs.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPublicClient, webSocket } from "viem";
import { WebSocketServer } from "ws";
import type { AddressInfo } from "node:net";

let server: WebSocketServer;
let url: string;
let lastMethod: string | undefined;

beforeAll(async () => {
  server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  server.on("connection", (socket) => {
    socket.on("message", (raw) => {
      const request = JSON.parse(String(raw)) as { id: number; method: string };
      lastMethod = request.method;
      if (request.method === "eth_blockNumber") {
        socket.send(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: "0x2a" }));
      }
    });
  });
  const address = server.address() as AddressInfo;
  url = `ws://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  // viem's transport owns its socket and exposes no close(); terminate the server side so the
  // suite does not hang waiting on an open connection.
  for (const client of server.clients) client.terminate();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("viem over the ws transport", () => {
  it("answers eth_blockNumber across a real WebSocket", async () => {
    const client = createPublicClient({
      transport: webSocket(url, { keepAlive: false, reconnect: false }),
    });

    // If ws were absent or incompatible with isows, the client would never open a socket and this
    // call would reject instead of returning the block number the fixture sent.
    await expect(client.getBlockNumber()).resolves.toBe(42n);
    expect(lastMethod).toBe("eth_blockNumber");
  });
});
