# Uniswap V2 Stop Order Demo

## Overview

This version of the demo is an upgrade-ready MVP for one active stop-loss order on Ethereum Sepolia + Reactive Lasna.

The key improvement over the original demo is explicit lifecycle tracking:

- callback contract stores one order and emits structured lifecycle events
- reactive contract tracks the same order through `Armed`, `Triggered`, `Executed`, `Failed`, or `Cancelled`
- callback-side business failures become observable failure events instead of opaque reverts

That gives the hackathon submission a cleaner proof story while keeping the feature scope intentionally small.

## Contracts

**Reactive Contract**: [UniswapDemoStopOrderReactive](./UniswapDemoStopOrderReactive.sol) now takes the concrete order parameters in its constructor, subscribes to one pair's `Sync` logs plus the callback contract's lifecycle events, and emits `Callback` when the threshold is crossed. This follows Reactive's dual-state model more closely: the ReactVM instance starts with the same order config as the Reactive Network instance instead of relying on a later admin write.

**Callback Contract**: [UniswapDemoStopOrderCallback](./UniswapDemoStopOrderCallback.sol) stores one stop-loss order, validates allowance and balance, re-checks price on execution, performs the swap, and emits either `StopOrderExecuted` or `StopOrderExecutionFailed`.

**Minimal Frontend**: [frontend/](./frontend) provides a static control panel for connect, approve, create-order, refresh-state, tx-link capture, and delivery observability across `pair Sync -> reactive trigger -> callback execution`.

## Order States

- Callback order states: `Created`, `Triggered`, `Executed`, `Failed`, `Cancelled`
- Reactive tracked states: `Armed`, `Triggered`, `Executed`, `Failed`, `Cancelled`
- Failure reasons: `PriceNotMet`, `InsufficientAllowance`, `InsufficientBalance`, `SwapFailed`, `InvalidState`, `MissingOrder`

## Tests

```bash
FOUNDRY_OFFLINE=true forge test --match-path test/demos/uniswap-v2-stop-order/UniswapStopOrderCallback.t.sol
FOUNDRY_OFFLINE=true forge test --match-path test/demos/uniswap-v2-stop-order/UniswapStopOrderReactive.t.sol
```

Covered cases:

- explicit order creation state
- below-threshold sync triggers callback
- above-threshold sync does not trigger
- repeated qualifying sync does not double-trigger
- missing allowance records failure
- price recovery before execution records failure
- unauthorized callback entrypoint still reverts

## Observability Console

The operator console now separates delivery diagnosis from swap prediction:

- **Prediction semantics** show three independent readings:
  - trigger condition: `already satisfied`, `crosses threshold`, or `not yet satisfied`
  - threshold direction: `moving deeper below`, `moving toward threshold`, `moving away from threshold`, or `holding`
  - pool balance tendency: `toward balance`, `away from balance`, or `holding balance`
- **Subscription observability** shows the latest block seen at each stage:
  - latest pair `Sync`
  - latest reactive event
  - latest `StopOrderTriggerAttempted`
  - latest callback execution event
- **Delivery health states** are automation-ready and intentionally machine-readable:
  - `healthy`
  - `paused_by_debt`
  - `qualifying_sync_without_trigger`
  - `callback_not_reached`

## Recovery Policy

Use the diagnostics in this order:

- If Reactive debt exceeds balance, fund the Reactive contract and run `coverDebt()` before trusting new delivery attempts.
- If debt is clear but a qualifying pair `Sync` still produces no trigger attempt, stop perturbing the pool and inspect subscription / delivery flow first.
- If a trigger attempt is visible but callback execution is still missing, inspect callback delivery before retrying.
- Re-arming or redeploying a fresh Reactive instance is a follow-up recovery action, not the first response to an unclear delivery path.

## Deployment

Environment variables:

- `DESTINATION_RPC`
- `DESTINATION_PRIVATE_KEY`
- `REACTIVE_RPC`
- `REACTIVE_PRIVATE_KEY`
- `DESTINATION_CALLBACK_PROXY_ADDR`
- `CLIENT_WALLET`
- `PAIR_ADDR`
- `TOKEN_ADDR`
- `SELL_TOKEN0`
- `ORDER_AMOUNT`
- `COEFFICIENT`
- `THRESHOLD`

Deployment and operator helpers:

```bash
./scripts/uniswap-v2-stop-order/deploy.sh
./scripts/uniswap-v2-stop-order/create-order.sh
./scripts/uniswap-v2-stop-order/trigger-demo.sh
```

Recommended flow:

- run `deploy.sh` to deploy the Sepolia callback contract first
- approve tokens
- run `create-order.sh` to create the Sepolia order and then deploy a fresh Reactive contract for that specific order on Lasna
- run `trigger-demo.sh` only after the order-specific Reactive contract exists and has been repaired

Reactive deployment still includes an explicit subscription repair transaction after the contract is created. We do not trust constructor-time registration as the only subscription path.

Standard recovery order:

- check order status, debt, reserves, and recent evidence first
- if debt is non-zero, fund the Reactive contract and run `coverDebt()`
- run `repairSubscriptions()` before assuming delivery is healthy again
- if you need a new order config, deploy a fresh Reactive instance for that order instead of mutating the old one in-place
- perturb the pair only after repair and re-arm are complete
- if a fresh repaired Reactive still cannot produce `StopOrderTriggerAttempted`, use `manualExecuteStopOrder()` only as an operator fallback for demos; treat the missing Reactive delivery as an external service blocker, not as proof that the Reactive path is healthy

## Submission Docs

- [Hackathon submission template](../../../docs/hackathon-submission-template.md)
- [From-scratch deployment guide](../../../docs/from-scratch-deployment-guide-zh.md)

## Stretch Goals

- add `take-profit` using the same threshold engine
- expand from one active order to many order IDs
- add pause/cancel UX
- introduce dynamic pair subscriptions
