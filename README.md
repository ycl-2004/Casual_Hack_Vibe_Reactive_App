# Reactive Stop Order MVP

Reactive Stop Order MVP is a professional hackathon demo of cross-chain event-driven stop-loss automation built on Ethereum Sepolia and Reactive Network Lasna.

The system watches a Uniswap V2 pair on Sepolia, detects reserve changes through `Sync` events, evaluates a stop-loss threshold inside a Reactive Contract on Lasna, and automatically calls a destination callback contract on Sepolia to execute the stop order when the condition is met.

This repository is intentionally focused on one clear, verifiable use case:

- one live stop-loss order at a time
- one observed Uniswap V2 pair
- one destination execution contract
- one order-specific Reactive contract per created order
- explicit success and failure states for demo proof and judging review

## Table of Contents

- [Project Summary](#project-summary)
- [Problem Statement](#problem-statement)
- [Why Reactive Contracts Matter](#why-reactive-contracts-matter)
- [Architecture](#architecture)
- [Origin Reactive and Destination Roles](#origin-reactive-and-destination-roles)
- [Repository Contents](#repository-contents)
- [Deployed Contract Addresses](#deployed-contract-addresses)
- [Verified End-to-End Transaction Record](#verified-end-to-end-transaction-record)
- [Post-Deployment Workflow](#post-deployment-workflow)
- [How To Run Locally](#how-to-run-locally)
- [Testing](#testing)
- [Submission Checklist](#submission-checklist)
- [Demo Video](#demo-video)
- [Important Implementation Note: Reactive Dual-State Model](#important-implementation-note-reactive-dual-state-model)

## Project Summary

This project demonstrates a stop-loss workflow that no longer depends on continuous manual monitoring or a private off-chain bot.

The operator:

1. deploys the destination callback contract on Sepolia
2. approves the sell token on Sepolia
3. creates a stop order on the callback contract
4. immediately deploys an order-specific Reactive contract on Lasna using the concrete order parameters
5. repairs subscriptions explicitly on Lasna
6. triggers a real pair reserve change on Sepolia
7. lets the Reactive contract detect the qualifying `Sync`
8. lets the Reactive contract call back into Sepolia automatically
9. records final execution state and all transaction hashes for proof

The result is a submission-ready automation story with explicit contract code, deployment scripts, tests, live transaction evidence, and a frontend that makes the full lifecycle visible.

## Problem Statement

Uniswap stop-loss behavior is easy to describe but hard to operate reliably without automation.

In a traditional setup, a user or operator must do at least one of the following:

- watch price movements continuously
- run an off-chain bot that polls or listens for pair events
- maintain a private automation service that reacts fast enough to market movement
- manually submit the execution transaction after seeing the threshold was crossed

This creates multiple problems:

- operational overhead
- missed execution windows
- dependence on centralized or semi-centralized infrastructure
- poor verifiability for hackathon judging because the key transition may still require manual intervention

Our project solves this by turning the observed on-chain market event into an on-chain reactive workflow:

- the market event is the Uniswap V2 `Sync`
- the threshold decision is evaluated by the Reactive Contract
- the destination action is a callback into the stop-order contract
- the result is stored as an explicit order state with machine-readable failure reasons

## Why Reactive Contracts Matter

The Reactive layer is the core of this project, not an accessory.

The Reactive contract solves the hardest part of the stop-loss workflow:

- continuously watching live on-chain market state
- reacting to reserve updates without relying on a private off-chain bot
- bridging the event-response logic from the observed pair into destination execution logic

Without the Reactive layer, this use case becomes much harder and in practice loses the main hackathon value proposition:

- the user would still need manual monitoring, or
- the team would have to introduce an always-on off-chain keeper, bot, or relayer service, or
- the system could not demonstrate autonomous event-driven execution in a clean, verifiable way

Why that matters:

- manual monitoring is unreliable and slow
- off-chain bots add trust assumptions and operational burden
- judges cannot easily distinguish automation from scripted manual intervention unless the event trail is explicit

Reactive Contracts make the automation verifiable at the contract and transaction level:

- source event observed on Sepolia
- reactive evaluation performed on Lasna
- destination execution performed on Sepolia
- final result visible through contract state and emitted events

## Architecture

The project is organized around three logical layers.

### 1. Observed Source Layer

The observed source is a Uniswap V2 pair on Ethereum Sepolia. In this version, there is no separate custom Origin contract because the project intentionally uses the live pair as the observable source of truth.

Observed source event:

- `Sync(uint112 reserve0, uint112 reserve1)` from the Uniswap V2 pair

Observed source purpose:

- express a real reserve change
- act as the condition input for stop-loss evaluation
- provide a judge-verifiable on-chain trigger point

### 2. Reactive Layer

The Reactive contract lives on Reactive Network Lasna.

Its responsibilities:

- subscribe to the Sepolia pair `Sync` event
- subscribe to callback lifecycle events
- store the order-specific parameters in the constructor
- evaluate whether the stop-loss threshold is met
- emit the callback payload toward the destination callback contract
- record trigger attempts and execution observations for proof

### 3. Destination Layer

The destination callback contract lives on Ethereum Sepolia.

Its responsibilities:

- store the stop order
- validate order state
- check balance and allowance
- re-check execution price
- perform the swap
- emit explicit success or failure events

## Origin Reactive and Destination Roles

The submission asks for Origin, Reactive, and Destination contracts. This repository maps those roles as follows.

### Origin Contract

For this version, the project does not use a separate custom Origin contract.

Instead:

- the observed Uniswap V2 pair acts as the event origin
- its `Sync` event is the source signal that the Reactive contract listens to

This means:

- custom Origin contract address: `N/A` in the current implementation
- observed Origin address for the workflow: the live Uniswap V2 pair on Sepolia

If judges require a strict “Origin contract” field, use the pair address and explain that the event source is the live pair rather than a synthetic origin contract.

### Reactive Contract

- contract: [UniswapDemoStopOrderReactive.sol](/Users/yichenlin/Desktop/Claude/Hack/reactive-smart-contract-demos-stop-order-mvp/src/demos/uniswap-v2-stop-order/UniswapDemoStopOrderReactive.sol)
- network: Reactive Network Lasna
- purpose: listen, evaluate threshold, and trigger the destination callback automatically

### Destination Contract

- contract: [UniswapDemoStopOrderCallback.sol](/Users/yichenlin/Desktop/Claude/Hack/reactive-smart-contract-demos-stop-order-mvp/src/demos/uniswap-v2-stop-order/UniswapDemoStopOrderCallback.sol)
- network: Ethereum Sepolia
- purpose: store the order and execute the stop-loss swap

### Token Contracts

The repository also includes the demo token source:

- [UniswapDemoToken.sol](/Users/yichenlin/Desktop/Claude/Hack/reactive-smart-contract-demos-stop-order-mvp/src/demos/uniswap-v2-stop-order/UniswapDemoToken.sol)

These token contracts are part of the demo environment and should remain in the repository because they help explain and reproduce the local test environment.

## Repository Contents

### Core Contracts

- [UniswapDemoStopOrderCallback.sol](/Users/yichenlin/Desktop/Claude/Hack/reactive-smart-contract-demos-stop-order-mvp/src/demos/uniswap-v2-stop-order/UniswapDemoStopOrderCallback.sol)
- [UniswapDemoStopOrderReactive.sol](/Users/yichenlin/Desktop/Claude/Hack/reactive-smart-contract-demos-stop-order-mvp/src/demos/uniswap-v2-stop-order/UniswapDemoStopOrderReactive.sol)
- [UniswapDemoToken.sol](/Users/yichenlin/Desktop/Claude/Hack/reactive-smart-contract-demos-stop-order-mvp/src/demos/uniswap-v2-stop-order/UniswapDemoToken.sol)

### Deployment and Operator Scripts

- [deploy.sh](/Users/yichenlin/Desktop/Claude/Hack/reactive-smart-contract-demos-stop-order-mvp/scripts/uniswap-v2-stop-order/deploy.sh)
- [create-order.sh](/Users/yichenlin/Desktop/Claude/Hack/reactive-smart-contract-demos-stop-order-mvp/scripts/uniswap-v2-stop-order/create-order.sh)
- [trigger-demo.sh](/Users/yichenlin/Desktop/Claude/Hack/reactive-smart-contract-demos-stop-order-mvp/scripts/uniswap-v2-stop-order/trigger-demo.sh)
- [execute-create-order.js](/Users/yichenlin/Desktop/Claude/Hack/reactive-smart-contract-demos-stop-order-mvp/scripts/uniswap-v2-stop-order/execute-create-order.js)
- [execute-trigger-demo.js](/Users/yichenlin/Desktop/Claude/Hack/reactive-smart-contract-demos-stop-order-mvp/scripts/uniswap-v2-stop-order/execute-trigger-demo.js)
- [terminal-drive-order.js](/Users/yichenlin/Desktop/Claude/Hack/reactive-smart-contract-demos-stop-order-mvp/scripts/uniswap-v2-stop-order/terminal-drive-order.js)

### Frontend

- [frontend/](/Users/yichenlin/Desktop/Claude/Hack/reactive-smart-contract-demos-stop-order-mvp/src/demos/uniswap-v2-stop-order/frontend)

### Tests

- [test/demos/uniswap-v2-stop-order](/Users/yichenlin/Desktop/Claude/Hack/reactive-smart-contract-demos-stop-order-mvp/test/demos/uniswap-v2-stop-order)

### Supporting Submission Docs

- [docs/hackathon-submission-template.md](/Users/yichenlin/Desktop/Claude/Hack/reactive-smart-contract-demos-stop-order-mvp/docs/hackathon-submission-template.md)
- [docs/from-scratch-deployment-guide-zh.md](/Users/yichenlin/Desktop/Claude/Hack/reactive-smart-contract-demos-stop-order-mvp/docs/from-scratch-deployment-guide-zh.md)

## Deployed Contract Addresses

The addresses below come from the currently verified live run captured during this repository session.

### Networks

- destination network: Ethereum Sepolia (`chainId = 11155111`)
- reactive network: Lasna (`chainId = 5318007`)

### Reactive Contract

- Reactive contract address: `0xB3EF735f6e3CCeC23cf4ee65Ccb764bfC61bA002`

### Destination Contracts

- callback contract address: `0xcc02079e2d3264d9e36884d00d70a4a9b37f46e8`

### Observed Origin Address

- observed Uniswap V2 pair address: `0xaa7969175dF41Aa05D365D007C72b3C6DF4b6600`

### Token Addresses

- token0 / sell token in the verified run: `0x67AF9f25C4CC747f40f41A30fC9dE495A2a00c22`
- token1 / buy token in the verified run: `0xbD00FBc738E1C7f1f40151184B226f4C2169d797`

### Origin Contract

- custom Origin contract: `N/A` in this version
- observed event origin used by the workflow: `0xaa7969175dF41Aa05D365D007C72b3C6DF4b6600`

## Verified End-to-End Transaction Record

The hackathon submission requires a real transaction trail. The following hashes come from one verified live end-to-end run.

### Current Verified Order

- order id: `9`
- sell token0: `true`
- threshold: `9500`
- coefficient: `10000`
- final callback state: `Executed`
- final callback failure reason: `None`

### Destination Transactions on Sepolia

1. Callback deployment
   - `0x55a61026944bfd0076b49c05ce607e8db337695652e0c2c335ee569afd7ed8e7`
2. Token approval
   - `0x126ed9c366bd7a59a1b99f1581239166a813a745b7eceaa8d93683177256b0bc`
3. Create stop order
   - `0x5caa1ea25c5377e8807eb8d8e53e743acfab55da31f0796d43337d4802efe206`
4. Pair-distortion transfer used during trigger preparation
   - `0x02e33580536cdbf8b68e92bfa5f82d039df17d9c12eb8e84046850a0e05424b2`
5. Pair swap that emitted the qualifying `Sync`
   - `0x35857495070f7b12220a59b9ab051236f63e03b25c5b7c6b8ddddb1aed7c3a26`
6. Callback execution result
   - `0xe2a741c78026da60370309bebc5d8ed99d454f415b9d1dd4157daa3dcfe539b4`

### Reactive Transactions on Lasna

1. Reactive deployment for the order-specific instance
   - `0xd8887774b41081af54082dac26e5c8dbc12ec11b27bd8e84cfdadc4d1d1eadc5`
2. Explicit subscription repair
   - `0x002561e26fd0a96dd9b71c72388fd86e5ffcd6868b97b0eb1211852c9bd00372`

### Destination Result Proof

For this verified run:

- the callback-side result is confirmed by the `StopOrderExecuted` event for `orderId = 9`
- the explicit Sepolia execution transaction hash is `0xe2a741c78026da60370309bebc5d8ed99d454f415b9d1dd4157daa3dcfe539b4`
- the callback order ended in `Executed`
- no manual execution was required

### Hash Recovery Note

The callback deployment hash above was recovered directly from the callback contract address page on the Sepolia explorer by checking the `Contract Creator` section. The callback execution result hash was recovered directly from Sepolia callback event logs for `orderId = 9`, and it matches the on-chain `StopOrderExecuted` event.

This means the team does not need to redeploy just to recover that hash.

## Post-Deployment Workflow

This section describes the complete deployed workflow in plain language, step by step.

1. The team deploys the destination callback contract on Ethereum Sepolia.
2. The team configures the frontend or scripts with the callback address, pair address, token addresses, and chain endpoints.
3. The client wallet approves the sell token for the callback contract on Sepolia.
4. The operator creates a stop order on the callback contract.
5. The create-order flow immediately deploys a fresh Reactive contract on Lasna using the concrete order data from that exact order.
6. The create-order flow explicitly runs subscription repair so the Reactive instance is subscribed to the observed pair and callback lifecycle events.
7. The system now waits for a live Sepolia pair update.
8. When the operator runs the trigger demo, the script first reads the actual pair reserves and the actual order data from chain state.
9. The trigger script computes the minimum viable reserve disturbance needed to generate a qualifying `Sync` for the current threshold.
10. The script submits the required transfer and pair swap on Sepolia.
11. The Uniswap V2 pair emits a fresh `Sync` event.
12. The Reactive contract on Lasna receives the observed event, evaluates the current reserve-derived price against the configured threshold, and decides whether the stop condition is met.
13. If the threshold is met, the Reactive contract emits the destination callback.
14. The callback contract on Sepolia receives the execution request and re-checks order validity, price condition, balance, and allowance.
15. If execution is valid, the callback contract performs the stop-loss swap and emits `StopOrderExecuted`.
16. If execution is no longer valid, the callback contract emits a structured failure event instead of failing silently.
17. The frontend and terminal diagnostics record the visible evidence trail across the pair event, reactive trigger attempt, and callback result.
18. The team then captures all deployed addresses and transaction hashes for the submission package.

## How To Run Locally

### Install Dependencies

```bash
npm install
```

### Start the Local UI

```bash
PORT=4174 npm run start:ui
```

Then open:

- [http://localhost:4174](http://localhost:4174)

### Recommended Local Demo Flow

1. Connect wallet
2. Approve
3. Create Order
4. Trigger Demo
5. Refresh and confirm callback terminal state

Important:

- the final UI flow does not require a separate “arm reactive” step
- `Create Order` already deploys the order-specific Reactive contract and repairs subscriptions
- `Trigger Demo` computes a live trigger plan from current reserves instead of relying on hard-coded manual trigger values

## Testing

### Frontend and Node-Based Local Tests

```bash
npm test
```

### Foundry Contract Tests

```bash
FOUNDRY_OFFLINE=true forge test --match-path test/demos/uniswap-v2-stop-order/UniswapStopOrderCallback.t.sol
FOUNDRY_OFFLINE=true forge test --match-path test/demos/uniswap-v2-stop-order/UniswapStopOrderReactive.t.sol
```

### What The Tests Cover

- stop order creation
- threshold evaluation
- qualifying `Sync` trigger behavior
- non-qualifying `Sync` behavior
- duplicate-trigger protection
- explicit failure handling for missing allowance
- price re-check behavior during execution
- frontend prediction and delivery diagnostics
- trigger-plan calculation for both order directions

## Submission Checklist

The final submission package should include the following items, all of which are supported by this repository structure.

### 1. Project Description

Included in this README and can be reused directly in the submission form.

### 2. Origin Contract, If Applicable

For this version:

- custom Origin contract: not used
- observed origin address: Uniswap V2 pair on Sepolia
- explanation: the pair itself is the event source and therefore serves as the origin of the observed workflow

### 3. All Deployed Contract Addresses

Included above in [Deployed Contract Addresses](#deployed-contract-addresses).

### 4. Problem and Solution Explanation

Included above in [Problem Statement](#problem-statement) and [Why Reactive Contracts Matter](#why-reactive-contracts-matter).

### 5. Post-Deployment Workflow

Included above in [Post-Deployment Workflow](#post-deployment-workflow).

### 6. Full Transaction Hash Record

Included above in [Verified End-to-End Transaction Record](#verified-end-to-end-transaction-record).

### 7. Demo Video

Still required before final submission.

Recommended video structure:

1. brief project introduction
2. architecture slide or diagram
3. deployed addresses
4. approve → create → trigger live walkthrough
5. callback state reaches `Executed`
6. close with transaction hashes and why the Reactive layer matters

## Demo Video

Add the final video link here before submission:

- demo video: `TBD`

The submission requirement says the video should be no longer than 5 minutes. A narrated UI walkthrough plus one architecture slide is likely the strongest format.

## Important Implementation Note: Reactive Dual-State Model

This project follows Reactive’s dual-state model more closely than the earlier patch version.

In the final architecture:

- the callback order is created on Sepolia
- the order-specific Reactive contract is deployed on Lasna with the same order parameters in its constructor
- the workflow does not rely on a later admin configuration write to define the tracked order

This matters because the Reactive Network readable state and the ReactVM execution state are not the same storage context.

As a result:

- callback terminal state is the source of truth for whether the stop-loss completed
- the callback `Executed` result is the proof of successful automation
- `getTrackedOrder()` on the Reactive side can still appear as `Armed` even after successful callback execution

For judging and submission, explain this clearly and use:

- callback terminal state
- callback execution event
- reactive deployment and repair txs
- observed pair `Sync` trigger tx

as the proof set for successful automation.

## Team Information

- team lead: `Yi-Chen Lin`
- team wallet address: `Yi-Chen Lin: 0xf47dE1c6226eb740B67F0ca7a0DA933860243B7d`
