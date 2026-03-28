#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
FRONTEND_CONFIG_PATH="$ROOT_DIR/src/demos/uniswap-v2-stop-order/frontend/demo-config.js"

: "${DESTINATION_RPC:?DESTINATION_RPC is required}"
: "${DESTINATION_PRIVATE_KEY:?DESTINATION_PRIVATE_KEY is required}"
: "${DESTINATION_CALLBACK_PROXY_ADDR:?DESTINATION_CALLBACK_PROXY_ADDR is required}"
: "${PAIR_ADDR:?PAIR_ADDR is required}"

ROUTER_ADDR="${ROUTER_ADDR:-0xC532a74256D3Db42D0Bf7a0400fEFDbad7694008}"

cd "$ROOT_DIR"

echo "Deploying callback contract..."
callback_output="$(
  forge create --broadcast \
    --rpc-url "$DESTINATION_RPC" \
    --private-key "$DESTINATION_PRIVATE_KEY" \
    src/demos/uniswap-v2-stop-order/UniswapDemoStopOrderCallback.sol:UniswapDemoStopOrderCallback \
    --value 0.02ether \
    --constructor-args "$DESTINATION_CALLBACK_PROXY_ADDR" "$ROUTER_ADDR"
)"
echo "$callback_output"

CALLBACK_ADDR="$(printf '%s\n' "$callback_output" | awk '/Deployed to:/{print $3}' | tail -n1)"

if [[ -z "$CALLBACK_ADDR" ]]; then
  echo "Could not parse CALLBACK_ADDR from forge output" >&2
  exit 1
fi

cat <<EOF

Deployment complete.
export CALLBACK_ADDR=$CALLBACK_ADDR
export PAIR_ADDR=$PAIR_ADDR
export ROUTER_ADDR=$ROUTER_ADDR
EOF

callback_config_addr="$(printf '%s' "$CALLBACK_ADDR" | tr '[:upper:]' '[:lower:]')"
pair_config_addr="$(printf '%s' "$PAIR_ADDR" | tr '[:upper:]' '[:lower:]')"
token_address="${TOKEN_ADDR:-}"
token_config_addr="$(printf '%s' "$token_address" | tr '[:upper:]' '[:lower:]')"
amount_tokens="${AMOUNT_TOKENS:-1}"
coefficient_value="${COEFFICIENT:-10000}"
threshold_value="${THRESHOLD:-9500}"
sell_token0_value="${SELL_TOKEN0:-true}"

cat > "$FRONTEND_CONFIG_PATH" <<EOF
export const STOP_ORDER_CONFIG = {
  callbackAddress: "$callback_config_addr",
  reactiveAddress: "",
  pairAddress: "$pair_config_addr",
  tokenAddress: "$token_config_addr",
  systemContractAddress: "0x0000000000000000000000000000000000ffffff",
  destinationRpc: "${DESTINATION_RPC}",
  reactiveRpc: "",
  destinationChainId: "11155111",
  reactiveChainId: "5318007",
  reactiveChainName: "Lasna",
  amountTokens: "$amount_tokens",
  coefficient: "$coefficient_value",
  threshold: "$threshold_value",
  sellToken0: $sell_token0_value,
  baselineReserve0: "10",
  baselineReserve1: "10"
};

if (typeof window !== "undefined") {
  window.STOP_ORDER_CONFIG = STOP_ORDER_CONFIG;
}
EOF

echo "Updated frontend config: $FRONTEND_CONFIG_PATH"
echo "Reactive should now be deployed after create-order, with the concrete order params baked into its constructor."
