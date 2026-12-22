import { describe, it, expect } from "vitest";
import { resolveRpcUrl } from "../src/index";

describe("read-only balance RPC", () => {
  it("defaults to the keyless public Base endpoint, never the Alchemy key", () => {
    expect(resolveRpcUrl({} as never)).toBe("https://mainnet.base.org");
    expect(
      resolveRpcUrl({ ALCHEMY_API_KEY: "k", ALCHEMY_BASE_URL: "https://base-mainnet.g.alchemy.com/v2/x" } as never),
    ).toBe("https://mainnet.base.org");
  });
  it("honours an explicit BASE_RPC_URL", () => {
    expect(resolveRpcUrl({ BASE_RPC_URL: "https://base-rpc.publicnode.com" } as never)).toBe("https://base-rpc.publicnode.com");
  });
});
