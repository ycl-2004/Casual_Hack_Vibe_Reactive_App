export const STOP_ORDER_CONFIG = {
  callbackAddress: "0xcc02079e2d3264d9e36884d00d70a4a9b37f46e8",
  reactiveAddress: "0xb2caf8b7e31d08f64182cd80b66be5c881ddbfd6",
  pairAddress: "0xaa7969175df41aa05d365d007c72b3c6df4b6600",
  tokenAddress: "0xbd00fbc738e1c7f1f40151184b226f4c2169d797",
  systemContractAddress: "0x0000000000000000000000000000000000ffffff",
  destinationRpc: "https://ethereum-sepolia.publicnode.com",
  reactiveRpc: "https://lasna-rpc.rnk.dev/",
  destinationChainId: "11155111",
  reactiveChainId: "5318007",
  reactiveChainName: "Lasna",
  amountTokens: "2",
  coefficient: "10000",
  threshold: "55000",
  sellToken0: false,
  baselineReserve0: "10",
  baselineReserve1: "10"
};

if (typeof window !== "undefined") {
  window.STOP_ORDER_CONFIG = STOP_ORDER_CONFIG;
}
