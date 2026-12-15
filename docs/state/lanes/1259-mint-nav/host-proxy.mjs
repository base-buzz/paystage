/**
 * A one-hop local proxy so a browser can load the built app as mint402.xyz.
 *
 * `next start` serves every host from one port, but a browser sends the Host header of the URL it opens. This
 * forwards to the app with the property's Host header, which is exactly what Cloudflare does at the edge.
 */
import http from "node:http";

const [targetPortArg, listenPortArg, host] = process.argv.slice(2);
const targetPort = Number(targetPortArg);
const listenPort = Number(listenPortArg);
if (!targetPort || !listenPort || !host) {
  console.error("usage: node host-proxy.mjs <target-port> <listen-port> <host>");
  process.exit(2);
}

const server = http.createServer((req, res) => {
  const headers = { ...req.headers, host };
  delete headers["accept-encoding"]; // keep the body plain for the browser; screenshots do not need compression
  const upstream = http.request(
    { hostname: "127.0.0.1", port: targetPort, path: req.url, method: req.method, headers },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    },
  );
  upstream.on("error", (error) => {
    res.writeHead(502, { "content-type": "text/plain" });
    res.end(String(error));
  });
  req.pipe(upstream);
});
server.listen(listenPort, "127.0.0.1", () => console.log(`proxy ${host} -> 127.0.0.1:${targetPort} on ${listenPort}`));
