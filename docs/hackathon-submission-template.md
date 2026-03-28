# Hackathon Submission Template

## Submission Capture Sheet

Use this same file as the single source of truth for the final submission package.

### Must Record Before Submission

- all deployed contract addresses
- the exact problem statement and why Reactive is required
- the full post-deployment workflow in plain language
- the full transaction-hash trail for one real end-to-end run
- the demo video link or uploaded asset reference
- the final public GitHub repo link
- the team lead name
- every team member wallet address

### Address Categories To Fill

- Reactive contract address on Lasna
- destination callback contract address on Sepolia
- observed Uniswap V2 pair address on Sepolia
- demo token addresses on Sepolia
- origin contract address
  for this version, usually `N/A` because the observed source is the live Uniswap V2 pair rather than a custom origin contract

### Transaction Categories To Fill

- destination callback deployment tx
- reactive deployment tx
- reactive subscription repair tx
- destination token approval tx
- destination create-stop-order tx
- origin / observed trigger tx that emitted the qualifying `Sync`
- destination execution-result tx
- optional supporting txs
  pair creation, token deployments, liquidity mint, retry runs, fresh redeploys

## Qualification Checklist

All submission materials should cover the items below.

- effective use of Reactive Contracts: yes, this project listens to Uniswap V2 `Sync` events and callback lifecycle events, then automatically triggers execution logic across chains
- complete contract code: repo includes the Reactive contract, Destination callback contract, token contract, deployment scripts, operator scripts, tests, and usage docs
- Origin contract: not applicable in this version because the observed event source is the live Uniswap V2 pair contract rather than a custom Origin contract
- deployed contract addresses: still need final filled values before submission
- problem and solution explanation: draft included below
- post-deployment workflow explanation: draft included below
- full transaction hash record: still need final filled values before submission
- demo video: still needed before submission

## What Must Stay In The Repo

Keep the repo limited to:

- `src/`
- `test/`
- `scripts/`
- `docs/hackathon-submission-template.md`
- `docs/from-scratch-deployment-guide-zh.md`
- root `README.md`
- config files such as `.gitignore`, `foundry.toml`, `package.json`

Remove or avoid committing:

- old beginner / troubleshooting / deep-dive docs
- local planning folders such as `docs/superpowers/`
- build artifacts such as `out/` and `cache/`
- system files such as `.DS_Store`
- secrets such as `.env`

## Form Draft

**ProjectName**
> Reactive Stop Order MVP

**ProjectDescription**
> A Reactive Network powered Uniswap V2 stop-loss MVP on Ethereum Sepolia + Reactive Lasna. The system watches Uniswap V2 pair `Sync` events, arms a tracked order from on-chain configuration, automatically triggers when the stop-loss threshold is crossed, re-verifies price on execution, and records explicit success or failure states for proof-driven submission. The architecture is intentionally upgrade-ready for take-profit and multi-order support.

**Github Repo Link**
> https://github.com/CasualHackathon/Let-s-vibe-Reactive-dApp

**Team Lead**
> Yi-Chen Lin

**Team Wallet Address**
> Yi-Chen Lin: 0xf47dE1c6226eb740B67F0ca7a0DA933860243B7d

## Submission Form Copy

Paste this block into the final submission portal and replace the remaining placeholders.

**ProjectName** (请输入您的项目名称 | 必填)
> Reactive Stop Order MVP

**ProjectDescription** (项目描述 | 必填)
> A Reactive Network powered Uniswap V2 stop-loss MVP on Ethereum Sepolia + Reactive Lasna. The system watches Uniswap V2 pair `Sync` events, automatically reacts to qualifying reserve changes, triggers callback execution on the destination chain, and records explicit success or failure states for verifiable automation.

**Github Repo Link** (开源仓库地址 - 项目必须开源)
> https://github.com/CasualHackathon/Let-s-vibe-Reactive-dApp

**Team Lead** (项目负责人姓名 | 必填)
> Yi-Chen Lin

**Team Wallet Address** (列出所有团队成员的钱包地址，用逗号分隔，例如：Alice:0x12345...，Bob:0x12345...):
> Yi-Chen Lin: 0xf47dE1c6226eb740B67F0ca7a0DA933860243B7d

## Problem And Why Reactive Matters

**What problem does this project solve?**
> Users normally need to watch market prices manually or run their own bots to protect positions with stop-loss logic on Uniswap V2. That creates operational burden, latency risk, and missed execution when the threshold is crossed.

**Why is Reactive necessary here?**
> The Reactive contract subscribes to Uniswap V2 pair `Sync` events and automatically triggers the destination callback flow when the stop-loss condition is met. Without the Reactive layer, the user would need an off-chain bot or constant manual monitoring to detect the event and submit the follow-up transaction. Reactive Contracts turn that event-response loop into a deterministic on-chain automation flow.

## Post-Deployment Workflow Draft

1. Deploy the destination callback contract on Ethereum Sepolia.
2. Approve the sell token for the callback contract on Sepolia.
3. Create a stop order on the callback contract.
4. Immediately deploy an order-specific Reactive contract on Lasna using that order's concrete parameters.
5. Run the Reactive subscription-repair transaction so the Lasna contract is explicitly subscribed to the Sepolia pair and callback lifecycle.
6. Read the live order and live pair reserves, then compute a trigger plan from the actual on-chain state.
7. Send the calculated pair-distortion transfer and pair swap on Sepolia so the pair emits a fresh qualifying `Sync` event.
8. Reactive detects the new `Sync` event, evaluates the stop-loss condition, and emits the callback to Sepolia automatically.
9. The callback contract re-checks execution conditions and executes the stop-loss swap, or records a structured failure if execution is no longer valid.
10. The operator records the final callback state, delivery evidence, deployed addresses, and all transaction hashes for submission proof.

## Deployed Address Record

**Reactive Contract Address**
> 0xB3EF735f6e3CCeC23cf4ee65Ccb764bfC61bA002

**Reactive Network**
> Lasna (`chainId = 5318007`)

**Destination Callback Contract Address**
> 0xcc02079e2d3264d9e36884d00d70a4a9b37f46e8

**Destination Network**
> Ethereum Sepolia (`chainId = 11155111`)

**Destination Token Contract Address: token0 / sell token**
> 0x67AF9f25C4CC747f40f41A30fC9dE495A2a00c22

**Destination Token Contract Address: token1 / buy token**
> 0xbD00FBc738E1C7f1f40151184B226f4C2169d797

**Observed Uniswap Pair Address**
> 0xaa7969175dF41Aa05D365D007C72b3C6DF4b6600

**Origin Contract Address**
> N/A in this version unless you later add a custom origin contract

**Latest Verified Live Order**
> orderId = 9

## Transaction Hash Record

**Destination: callback deployment tx**
> 0x55a61026944bfd0076b49c05ce607e8db337695652e0c2c335ee569afd7ed8e7

**Reactive: reactive deployment tx**
> 0xd8887774b41081af54082dac26e5c8dbc12ec11b27bd8e84cfdadc4d1d1eadc5

**Reactive: subscription repair tx**
> 0x002561e26fd0a96dd9b71c72388fd86e5ffcd6868b97b0eb1211852c9bd00372

**Destination: token approval tx**
> 0x126ed9c366bd7a59a1b99f1581239166a813a745b7eceaa8d93683177256b0bc

**Destination: create stop order tx**
> 0x5caa1ea25c5377e8807eb8d8e53e743acfab55da31f0796d43337d4802efe206

**Reactive: order-specific config path**
> No separate configure tx in the final architecture.
>
> The order configuration is baked into the Reactive constructor so the RN-side instance and ReactVM start from the same order parameters.

**Origin or observed trigger tx**
> Pair-distortion transfer: 0x02e33580536cdbf8b68e92bfa5f82d039df17d9c12eb8e84046850a0e05424b2
>
> Pair swap that emitted the qualifying `Sync`: 0x35857495070f7b12220a59b9ab051236f63e03b25c5b7c6b8ddddb1aed7c3a26

**Destination: final execution or failure tx**
> 0xe2a741c78026da60370309bebc5d8ed99d454f415b9d1dd4157daa3dcfe539b4
>
> This is the Sepolia transaction that emitted `StopOrderExecuted` for `orderId = 9`.

## Current Verified End-To-End Run

This is the live run we have already verified in this repo session.

- callback contract: `0xcc02079e2d3264d9e36884d00d70a4a9b37f46e8`
- reactive contract: `0xB3EF735f6e3CCeC23cf4ee65Ccb764bfC61bA002`
- pair: `0xaa7969175dF41Aa05D365D007C72b3C6DF4b6600`
- sell token: `0x67AF9f25C4CC747f40f41A30fC9dE495A2a00c22`
- buy token: `0xbD00FBc738E1C7f1f40151184B226f4C2169d797`
- order id: `9`
- threshold: `9500`
- callback final state: `Executed`
- callback failure reason: `None`

Important interpretation note:

- `Callback state = Executed` is the source of truth for successful automatic completion.
- `getTrackedOrder()` on the Reactive contract can still show `Armed` because RN-side readable storage and ReactVM execution state are separate in Reactive's dual-state model.
- For the submission, describe this honestly and use callback terminal state plus delivery evidence as the proof that the reactive workflow succeeded.

## Extra Values To Keep Recording

- callback deployment hash for the exact callback address you finally submit
- explorer link for the callback `StopOrderExecuted` event for `orderId = 9`
- explorer link for the pair `Sync` event emitted by the trigger swap
- explorer link for the Reactive deployment and repair txs
- demo video link
- final team lead name
- final team member wallet list if more addresses need to be added beyond the current lead wallet

## Still Missing Before Final Submission

- final public repo state pushed to GitHub
- confirmed team lead name
- confirmed wallet addresses for every team member beyond the currently recorded lead wallet
- final deployed addresses copied into this template
- final tx hashes copied into this template
- demo video link or uploaded video asset
