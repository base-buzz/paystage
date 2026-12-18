# `@paystage/ask` examples

All three fixtures import the package from this repo (`npm run build` first); the package has no
runtime dependencies and no dependency on PayStage's API.

| runtime | fixture | run |
| --- | --- | --- |
| browser app | [`browser.html`](./browser.html) + [`demo-server.mjs`](./demo-server.mjs) | `node examples/ask/demo-server.mjs` then open `http://127.0.0.1:4181/` |
| Node agent | [`node-agent.mjs`](./node-agent.mjs) | `node examples/ask/node-agent.mjs` |
| serverless handler | [`serverless-handler.mjs`](./serverless-handler.mjs) | `node examples/ask/serverless-handler.mjs` |

The demo server serves the browser fixture with a board row built from the shipped verified-payee
and deny lists, and signs a real ES256 mandate for an approve-for-period decision.
