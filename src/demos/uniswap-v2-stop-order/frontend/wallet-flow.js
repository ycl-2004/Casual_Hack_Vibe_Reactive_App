export function toChainHex(chainId) {
  return `0x${BigInt(chainId).toString(16)}`;
}

export function createWalletActionPlan({ currentChainId, targetChainId, walletConnected }) {
  const normalizedCurrent = currentChainId ? BigInt(currentChainId).toString() : null;
  const normalizedTarget = BigInt(targetChainId).toString();

  return {
    requiresConnection: !walletConnected,
    requiresSwitch: Boolean(walletConnected && normalizedCurrent && normalizedCurrent !== normalizedTarget),
    targetChainHex: toChainHex(normalizedTarget)
  };
}

export function describeWalletActionError(error) {
  if (error?.code === 4001) {
    return "The wallet request was rejected. Please approve the MetaMask prompt to continue.";
  }

  if (error?.code === 4902) {
    return "The destination chain is not available in MetaMask yet. Add or switch the chain first, then retry.";
  }

  return error?.shortMessage || error?.message || "The wallet action failed before MetaMask could send the transaction.";
}
