/**
 * The hosted production tree carries `ws` only transitively (viem -> isows -> ws and
 * @solana/rpc-subscriptions-channel-websocket -> ws). #930 pins that copy to 8.23.1 through the
 * `overrides` field in apps/hosted/package.json, because apps/hosted keeps its own lockfile.
 *
 * This test proves the transport still speaks JSON-RPC over a real WebSocket after the pin without
 * declaring `ws` as a direct dependency: the server is a minimal RFC 6455 handshake on node:http.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { createPublicClient, webSocket } from "viem";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

let server: Server;
let url: string;
let lastMethod: string | undefined;
const sockets = new Set<Duplex>();

interface Frame {
  opcode: number;
  payload: Buffer;
  consumed: number;
}

function decodeClientFrame(buf: Buffer): Frame | null {
  if (buf.length < 2) return null;
  const first = buf[0]!;
  const second = buf[1]!;
  const opcode = first & 0x0f;
  const masked = (second & 0x80) !== 0;
  let length = second & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buf.length < 4) return null;
    length = buf.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    if (buf.length < 10) return null;
    length = Number(buf.readBigUInt64BE(2));
    offset = 10;
  }
  const maskLength = masked ? 4 : 0;
  if (buf.length < offset + maskLength + length) return null;
  const mask = masked ? buf.subarray(offset, offset + 4) : undefined;
  offset += maskLength;
  const payload = Buffer.from(buf.subarray(offset, offset + length));
  if (mask) {
    for (let i = 0; i < payload.length; i += 1) payload[i] = payload[i]! ^ mask[i % 4]!;
  }
  return { opcode, payload, consumed: offset + length };
}

function encodeText(text: string): Buffer {
  const payload = Buffer.from(text, "utf8");
  if (payload.length < 126) return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  const head = Buffer.alloc(4);
  head[0] = 0x81;
  head[1] = 126;
  head.writeUInt16BE(payload.length, 2);
  return Buffer.concat([head, payload]);
}

beforeAll(async () => {
  server = createServer();
  server.on("upgrade", (_req, socket, head) => {
    const key = _req.headers["sec-websocket-key"];
    if (typeof key !== "string") {
      socket.destroy();
      return;
    }
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    const accept = createHash("sha1").update(`${key}${GUID}`).digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    let pending = Buffer.alloc(0);
    if (head.length > 0) pending = Buffer.concat([pending, head]);
    const drain = () => {
      for (;;) {
        const frame = decodeClientFrame(pending);
        if (!frame) return;
        pending = pending.subarray(frame.consumed);
        if (frame.opcode === 0x8) {
          socket.end();
          return;
        }
        if (frame.opcode !== 0x1) continue;
        const request = JSON.parse(frame.payload.toString("utf8")) as { id: number; method: string };
        lastMethod = request.method;
        if (request.method === "eth_blockNumber") {
          socket.write(encodeText(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: "0x2a" })));
        }
      }
    };
    drain();
    socket.on("data", (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      drain();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address() as AddressInfo;
  url = `ws://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  for (const socket of sockets) socket.destroy();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("viem over the ws transport", () => {
  it("answers eth_blockNumber across a real WebSocket", async () => {
    const client = createPublicClient({
      transport: webSocket(url, { keepAlive: false, reconnect: false }),
    });
    await expect(client.getBlockNumber()).resolves.toBe(42n);
    expect(lastMethod).toBe("eth_blockNumber");
  });
});
