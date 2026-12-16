# Vendored Agent Plugins schemas

These are the official machine-readable schemas from
[`agentplugins/agent-plugins-spec`](https://github.com/agentplugins/agent-plugins-spec), copied so the
conformance check and the package tests validate **offline** against the published contract. A client
MUST NOT retrieve a schema while loading a plugin (Agent Plugins §5.2 / §7.2.1 / §7.3.1), and CI must
not depend on the network.

| Directory | Spec release | Git tag | Commit | Canonical `$id` |
| --- | --- | --- | --- | --- |
| `agent-plugins/1.0.0/` | 1.0.0 | `v1.0.0` | `bd383552095128f6effe895b9257cfd580a6d179` | `https://agent-plugins.org/schemas/1.0.0/` |
| `agent-plugins/1.1.0/` | 1.1.0 | `v1.1.0` | `3d00b03add3144cf21697ece5b233cb2af41d886` | `https://agent-plugins.org/schemas/1.1.0/` |

Fetched 2026-12-16 from `https://raw.githubusercontent.com/agentplugins/agent-plugins-spec/<tag>/schemas/<version>/`.
Agent Plugins 1.1.0 was published while this package was being built (tag `v1.1.0`, commit `3d00b03`,
2026-12-16T00:35Z), superseding 1.0.0 as the current release. `plugin.json` targets 1.1.0; the 1.0.0
schemas are kept so the check still proves the manifest is compatible with both when only `$schema` is
re-pointed.
