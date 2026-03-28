# Reactive Stop Order MVP Project Guide and From-Scratch Deployment Manual

This guide is for anyone who wants a complete explanation of the project and a practical path to running it.

It is written for three audiences:

- friends or judges who want to understand what the project does
- developers who want to run tests and inspect the architecture locally
- builders who want to reproduce the full live Sepolia + Reactive Lasna workflow from scratch

The goal is to make the project understandable as a real system, not just a hackathon snapshot.

## 1. What This Project Is

Reactive Stop Order MVP is a cross-chain, event-driven stop-loss automation demo built on:

- Ethereum Sepolia
- Reactive Network Lasna

The system watches a live Uniswap V2 pair on Sepolia. When the pair emits a fresh `Sync` event and the reserve-derived price crosses the configured threshold, a Reactive contract on Lasna automatically triggers a destination callback contract on Sepolia to execute the stop order.

In plain language:

- the pair is the observed market source
- the Reactive contract is the event-driven decision layer
- the callback contract is the execution layer

The project is intentionally narrow and clear:

- one active stop order at a time
- one observed pair
- one callback contract
- one order-specific Reactive contract deployed for that order

That narrow scope makes the system easier to reason about, test, and prove with live transaction evidence.

## 2. Why This Project Exists

Stop-loss behavior is conceptually simple, but reliable automation is not.

Without a Reactive workflow, teams usually need one of the following:

- manual monitoring
- an off-chain bot
- a custom private automation service
- manual follow-up transactions after a threshold is crossed

That creates real problems:

- the operator has to keep watching the market
- the automation becomes harder to trust
- the response flow is less verifiable
- the system depends on off-chain infrastructure instead of on-chain event-response logic

This project demonstrates a cleaner model:

- listen to a real on-chain event
- evaluate the threshold in a Reactive contract
- trigger execution back on the destination chain
- record explicit success or failure states

## 3. Why Reactive Matters Here

Reactive is the core idea of the system, not just an extra network used for branding.

The Reactive contract is responsible for:

- subscribing to live Uniswap pair `Sync` events
- evaluating the stop-loss threshold from current reserve state
- bridging observed market movement into destination execution logic

Without Reactive, the stop-loss flow would still need:

- a private keeper
- a bot server
- or manual execution

This repository is trying to show that the event-response loop itself can be expressed and observed on-chain.

## 4. Architecture Overview

The system has three main layers.

### Observed Source Layer

The observed source is a live Uniswap V2 pair on Sepolia.

Important detail:

- there is no separate custom Origin contract in this version
- the pair itself is the observed event origin

The key event is:

- `Sync(uint112 reserve0, uint112 reserve1)`

### Reactive Layer

The Reactive contract lives on Reactive Network Lasna.

Its main responsibilities are:

- subscribe to the pair `Sync` event
- subscribe to callback lifecycle events
- hold order-specific parameters in the constructor
- decide whether the threshold has been crossed
- emit the callback payload if execution should happen
- record trigger attempts and execution observations

### Destination Layer

The destination callback contract lives on Sepolia.

Its main responsibilities are:

- store the order
- validate order state
- re-check balance and allowance
- re-check execution price
- perform the swap
- emit explicit success or failure events

## 5. Repository Map

The most important parts of the repo are:

- `src/demos/uniswap-v2-stop-order/`
  - core contracts and frontend
- `scripts/uniswap-v2-stop-order/`
  - deploy, create-order, trigger, and terminal helpers
- `test/demos/uniswap-v2-stop-order/`
  - Foundry and Node-based tests
- `README.md`
  - public project overview
- `docs/from-scratch-deployment-guide-zh.md`
  - Chinese version of this guide

## 6. What You Need Before Running It

Before you start, make sure you have:

- Node.js and npm
- Foundry installed
- Sepolia RPC access
- Reactive Lasna RPC access
- a funded Sepolia wallet
- a funded Lasna wallet

You will also need a local `.env` file.

## 7. Environment Variables

Create a `.env` file in the project root and define:

```bash
DESTINATION_RPC=
DESTINATION_PRIVATE_KEY=
REACTIVE_RPC=
REACTIVE_PRIVATE_KEY=
DESTINATION_CALLBACK_PROXY_ADDR=
CLIENT_WALLET=
PAIR_ADDR=
TOKEN_ADDR=
SELL_TOKEN0=
ORDER_AMOUNT=
COEFFICIENT=
THRESHOLD=
```

What these mean:

- `DESTINATION_RPC`
  - Sepolia RPC endpoint
- `DESTINATION_PRIVATE_KEY`
  - private key used for Sepolia transactions
- `REACTIVE_RPC`
  - Lasna RPC endpoint
- `REACTIVE_PRIVATE_KEY`
  - private key used for Lasna transactions
- `DESTINATION_CALLBACK_PROXY_ADDR`
  - callback contract address used by scripts and local UI
- `CLIENT_WALLET`
  - end-user wallet address used for LP minting or order ownership flows
- `PAIR_ADDR`
  - observed Uniswap V2 pair
- `TOKEN_ADDR`
  - token being sold in the stop-order flow
- `SELL_TOKEN0`
  - `true` if the sold asset is token0, otherwise `false`
- `ORDER_AMOUNT`
  - amount to sell, in raw token units
- `COEFFICIENT`
  - pricing coefficient used by the stop-order logic
- `THRESHOLD`
  - stop-loss threshold used for evaluation

Important:

- do not commit `.env`
- if you rebuild the environment from scratch, you will update several of these values as new contracts are deployed

## 8. Fastest Local Read-Only Path

If you only want to inspect the project without sending transactions:

1. Install dependencies:

```bash
npm install
```

2. Run tests:

```bash
npm test
FOUNDRY_OFFLINE=true forge test --match-path test/demos/uniswap-v2-stop-order/UniswapStopOrderCallback.t.sol
FOUNDRY_OFFLINE=true forge test --match-path test/demos/uniswap-v2-stop-order/UniswapStopOrderReactive.t.sol
```

3. Start the local UI:

```bash
PORT=4174 npm run start:ui
```

4. Open:

- [http://localhost:4174](http://localhost:4174)

This path is useful if you want to:

- inspect the UI
- understand the contract flow
- review the trigger-plan logic
- demonstrate the architecture without rebuilding the whole live environment

## 9. Recommended Live Demo Flow

If you already have a working `.env` and just want to run the main stop-order flow:

1. Load `.env`
2. Start the local UI
3. Connect the wallet in the browser
4. Approve the sell token
5. Create the stop order
6. Let the create-order flow deploy the order-specific Reactive contract and repair subscriptions
7. Run Trigger Demo
8. Refresh and confirm the callback terminal state and evidence trail

Key behavior in the current version:

- there is no separate "arm reactive" step
- `Create Order` already handles Reactive deployment and subscription repair
- `Trigger Demo` computes a trigger plan from live reserves instead of using hard-coded disturbance values

## 10. Full From-Scratch Rebuild Flow

If you want a completely fresh environment rather than reusing old addresses, the usual sequence is:

1. run local tests first
2. deploy fresh test tokens
3. create a new Uniswap pair
4. inject fresh liquidity
5. deploy a fresh callback contract
6. approve the sell token
7. create a fresh stop order
8. let the system deploy a fresh order-specific Reactive contract
9. run trigger planning and execution
10. inspect callback state and Reactive evidence

This section below expands each step.

## 11. Step-by-Step From Scratch

### Step 1: Enter the Project Directory

```bash
cd /path/to/reactive-smart-contract-demos-stop-order-mvp
```

### Step 2: Load the Environment

```bash
set -a
source .env
set +a
```

### Step 3: Confirm Key Variables Are Present

```bash
echo $DESTINATION_RPC
echo $REACTIVE_RPC
echo $CLIENT_WALLET
echo $DESTINATION_CALLBACK_PROXY_ADDR
```

If any of these are empty, stop and fix the environment first.

### Step 4: Run Local Tests Before Deploying

```bash
FOUNDRY_OFFLINE=true forge test
```

If tests fail, fix that before you start sending real transactions.

### Step 5: Deploy Fresh Test Tokens

Deploy token `TK1`:

```bash
forge create --broadcast \
  --rpc-url "$DESTINATION_RPC" \
  --private-key "$DESTINATION_PRIVATE_KEY" \
  src/demos/uniswap-v2-stop-order/UniswapDemoToken.sol:UniswapDemoToken \
  --constructor-args TK1 TK1
```

Deploy token `TK2`:

```bash
forge create --broadcast \
  --rpc-url "$DESTINATION_RPC" \
  --private-key "$DESTINATION_PRIVATE_KEY" \
  src/demos/uniswap-v2-stop-order/UniswapDemoToken.sol:UniswapDemoToken \
  --constructor-args TK2 TK2
```

Record the deployed token addresses and export them into the current shell:

```bash
export TOKEN0_ADDR=<new TK1 address>
export TOKEN1_ADDR=<new TK2 address>
```

### Step 6: Create a Fresh Pair

```bash
cast send 0x7E0987E5b3a30e3f2828572Bb659A548460a3003 \
  "createPair(address,address)" \
  --rpc-url "$DESTINATION_RPC" \
  --private-key "$DESTINATION_PRIVATE_KEY" \
  "$TOKEN0_ADDR" "$TOKEN1_ADDR"
```

Then export the new pair:

```bash
export PAIR_ADDR=<new pair address>
```

### Step 7: Add Liquidity

Transfer token0 into the pair:

```bash
cast send "$TOKEN0_ADDR" \
  "transfer(address,uint256)" \
  --rpc-url "$DESTINATION_RPC" \
  --private-key "$DESTINATION_PRIVATE_KEY" \
  "$PAIR_ADDR" 10000000000000000000
```

Transfer token1 into the pair:

```bash
cast send "$TOKEN1_ADDR" \
  "transfer(address,uint256)" \
  --rpc-url "$DESTINATION_RPC" \
  --private-key "$DESTINATION_PRIVATE_KEY" \
  "$PAIR_ADDR" 10000000000000000000
```

Mint the LP position:

```bash
cast send "$PAIR_ADDR" \
  "mint(address)" \
  --rpc-url "$DESTINATION_RPC" \
  --private-key "$DESTINATION_PRIVATE_KEY" \
  "$CLIENT_WALLET"
```

### Step 8: Set Demo Defaults

Before deploying the callback, it helps to set the core order parameters:

```bash
export TOKEN_ADDR="$TOKEN0_ADDR"
export SELL_TOKEN0=true
export ORDER_AMOUNT=1000000000000000000
export COEFFICIENT=10000
export THRESHOLD=9500
export AMOUNT_TOKENS=1
```

Why `9500` is useful for a first clean demo:

- it usually requires a smaller reserve disturbance than a stricter threshold like `8000`
- it makes the trigger easier to observe during a first full-system run

### Step 9: Deploy the Callback Contract

```bash
./scripts/uniswap-v2-stop-order/deploy.sh
```

Record the new callback address and export it:

```bash
export CALLBACK_ADDR=<new callback address>
export ROUTER_ADDR=0xC532a74256D3Db42D0Bf7a0400fEFDbad7694008
```

Important:

- `deploy.sh` deploys the callback contract
- the Reactive contract is not deployed here anymore
- the current architecture deploys the order-specific Reactive contract after the stop order is created

### Step 10: Approve the Sell Token

```bash
cast send "$TOKEN_ADDR" \
  "approve(address,uint256)" \
  --rpc-url "$DESTINATION_RPC" \
  --private-key "$DESTINATION_PRIVATE_KEY" \
  "$CALLBACK_ADDR" "$ORDER_AMOUNT"
```

### Step 11: Create the Stop Order

```bash
./scripts/uniswap-v2-stop-order/create-order.sh
```

This flow now does two important things:

- creates the stop order on Sepolia
- deploys a fresh order-specific Reactive contract on Lasna and runs `repairSubscriptions()`

Record:

- `ORDER_ID`
- `REACTIVE_ADDR`

### Step 12: Verify the Order Exists

Check the callback-side order:

```bash
cast call "$CALLBACK_ADDR" "getOrderView(uint256)" "$ORDER_ID" --rpc-url "$DESTINATION_RPC"
```

Check the Reactive-side tracked order:

```bash
cast call "$REACTIVE_ADDR" "getTrackedOrder()" --rpc-url "$REACTIVE_RPC"
```

If the Reactive call no longer returns a missing-order style result, the new Reactive contract is tracking the order.

### Step 13: Preview the Trigger Plan Without Sending Transactions

```bash
export TRIGGER_DEMO_DRY_RUN=1
./scripts/uniswap-v2-stop-order/trigger-demo.sh
unset TRIGGER_DEMO_DRY_RUN
```

The dry run tells you:

- current observed price
- threshold
- minimum required input
- recommended buffered input
- expected swap direction

### Step 14: Execute the Trigger

```bash
./scripts/uniswap-v2-stop-order/trigger-demo.sh
```

This flow:

- reads the real order
- reads live pair reserves
- computes the input needed to cross the threshold
- sends the transfer into the pair
- executes the swap
- causes the pair to emit a fresh `Sync`

### Step 15: Inspect Final State

The final state can be inspected in several ways:

- refresh the UI
- inspect callback events on Sepolia
- inspect the callback order state
- inspect terminal evidence from the scripts

What you want to see in a successful run:

- the pair emitted a qualifying `Sync`
- the Reactive contract observed and responded to it
- the callback contract emitted `StopOrderExecuted`
- the callback terminal state is `Executed`

## 12. Terminal-Driven Entry Points

If you prefer not to use the browser, these are the main entry points:

- `./scripts/uniswap-v2-stop-order/deploy.sh`
- `./scripts/uniswap-v2-stop-order/create-order.sh`
- `./scripts/uniswap-v2-stop-order/trigger-demo.sh`
- `node scripts/uniswap-v2-stop-order/terminal-drive-order.js`

## 13. Testing

Run frontend and Node-based tests:

```bash
npm test
```

Run callback contract tests:

```bash
FOUNDRY_OFFLINE=true forge test --match-path test/demos/uniswap-v2-stop-order/UniswapStopOrderCallback.t.sol
```

Run Reactive contract tests:

```bash
FOUNDRY_OFFLINE=true forge test --match-path test/demos/uniswap-v2-stop-order/UniswapStopOrderReactive.t.sol
```

What the tests cover:

- order creation
- threshold evaluation
- qualifying and non-qualifying `Sync` behavior
- duplicate-trigger protection
- failure states for missing allowance
- price re-check behavior
- frontend diagnostics and trigger-planning logic

## 14. How To Explain the Project to Someone Else

If you need to explain the project quickly, the cleanest summary is:

1. A live Uniswap pair emits `Sync` when reserves change.
2. A Reactive contract on Lasna listens to that event.
3. If the reserve-derived price crosses the stop-loss threshold, the Reactive contract triggers a callback on Sepolia.
4. The callback contract re-checks execution conditions and performs the stop-loss swap.
5. The system records explicit success or failure evidence that can be shown in the UI, logs, and chain history.

If you need a one-sentence version:

> This project turns a live Uniswap reserve update into a cross-chain, event-driven stop-loss execution flow using Reactive Network.

## 15. Important Implementation Note: Reactive Dual-State Model

This project follows Reactive's dual-state model more closely than an earlier patch version.

In the current architecture:

- the callback order is created on Sepolia
- the order-specific Reactive contract is deployed on Lasna with concrete order parameters in its constructor
- the workflow does not depend on a later admin-side configure call

That matters because Reactive's readable contract state and ReactVM execution state are not identical storage contexts.

As a result:

- callback terminal state is the most reliable source of truth for final success
- callback execution events are the strongest proof of automatic completion
- `getTrackedOrder()` on the Reactive side may still look like `Armed` even after the callback completed successfully

When presenting the proof of success, the strongest evidence set is:

- callback terminal state
- callback execution event
- Reactive deployment and repair transactions
- the observed pair `Sync` trigger transaction
