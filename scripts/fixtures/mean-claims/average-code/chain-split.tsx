// #2111 negative fixture: a local variable named average beside seller trips the claim guard.
export const cell = (seller: { income7dUsd: number; transfers7d: number }) => {
  const average = perTransferIncome(seller.income7dUsd, seller.transfers7d);
  return average === null ? "not measured" : `${inflowMoney(average)}/reported transfer`;
};
