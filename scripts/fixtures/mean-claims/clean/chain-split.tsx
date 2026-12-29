// #2111: the ratio is named per-transfer.
export const cell = (seller: { income7dUsd: number; transfers7d: number }) => {
  const perTransfer = perTransferIncome(seller.income7dUsd, seller.transfers7d);
  return perTransfer === null ? "not measured" : `${inflowMoney(perTransfer)}/reported transfer`;
};
