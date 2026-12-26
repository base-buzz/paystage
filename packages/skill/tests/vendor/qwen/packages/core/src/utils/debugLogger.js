// Minimal shim for Qwen's createDebugLogger, used only so hookAggregator.ts can be loaded
// under Node's type stripping. The differential calls no logger-backed code paths.
export function createDebugLogger() {
  return { debug() {}, warn() {}, info() {}, error() {} };
}
