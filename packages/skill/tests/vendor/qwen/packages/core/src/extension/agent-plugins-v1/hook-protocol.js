// Re-export shim: Qwen's hookAggregator.ts imports hook-protocol.js, while Node loads the
// verbatim vendored TypeScript file with type stripping. Re-export the same module so the
// `portableGrant` symbol identity is shared between the protocol and the aggregator.
export * from './hook-protocol.ts';
