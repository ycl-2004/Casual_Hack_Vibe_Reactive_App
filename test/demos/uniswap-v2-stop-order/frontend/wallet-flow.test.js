import test from "node:test";
import assert from "node:assert/strict";

import {
  createWalletActionPlan,
  describeWalletActionError
} from "../../../../src/demos/uniswap-v2-stop-order/frontend/wallet-flow.js";

test("createWalletActionPlan requires a chain switch when wallet is on the wrong network", () => {
  const plan = createWalletActionPlan({
    currentChainId: "5318007",
    targetChainId: "11155111",
    walletConnected: true
  });

  assert.equal(plan.requiresConnection, false);
  assert.equal(plan.requiresSwitch, true);
  assert.equal(plan.targetChainHex, "0xaa36a7");
});

test("createWalletActionPlan requests connection when no wallet session exists", () => {
  const plan = createWalletActionPlan({
    currentChainId: null,
    targetChainId: "11155111",
    walletConnected: false
  });

  assert.equal(plan.requiresConnection, true);
  assert.equal(plan.requiresSwitch, false);
});

test("describeWalletActionError explains a rejected wallet request", () => {
  const message = describeWalletActionError({ code: 4001 });
  assert.match(message, /wallet request was rejected/i);
});

test("describeWalletActionError explains unsupported chain errors", () => {
  const message = describeWalletActionError({ code: 4902 });
  assert.match(message, /chain is not available/i);
});
