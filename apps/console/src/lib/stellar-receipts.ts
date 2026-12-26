import RAW from "@/lib/stellar-receipts.generated.json";

/**
 * **Stellar USDC receipts beside Base-USDC demand (#1610, R581).**
 *
 * Stellar x402 settlement is a Soroban `invoke_host_function` calling the USDC Stellar Asset Contract, so the
 * payment appears in Horizon `asset_balance_changes`, not as a classic `payment` operation. This reader reads the
 * committed dated artifact derived from the R581 Horizon capture, which counted both `payment` ops and the SAC
 * transfers. A classic-payment-only reader returns 0 USDC for most of the 11 payees and would turn Stellar into a
 * checkbox; the artifact records that split so the page cannot hide it.
 *
 * Every figure, label and sentence on the page comes from the artifact mirror. The guard refuses a surface that
 * claims "checked box", reads the transfers as paid calls, or says Stellar demand equals Base demand.
 */

export interface StellarReceiptsPayee {
  payee: string;
  hosts: string[];
  transfers: number;
  usdc: string;
  usdcDisplay: string;
  senders: number;
  from: string | null;
  to: string | null;
  classicPaymentTransfers: number;
  classicPathPaymentTransfers: number;
  invokeHostFunctionTransfers: number;
}

export interface StellarReceiptsSender {
  address: string;
  shortAddress: string;
  transfers: number;
  usdc: string;
  usdcDisplay: string;
  payees: number;
  name?: string;
  kind?: string;
  label?: string;
  source?: string | null;
}

export interface StellarMonitorWallet {
  address: string;
  shortAddress: string;
  name: string;
  kind: string;
  label: string;
  source: string | null;
  transfers: number;
  usdc: string;
  usdcDisplay: string;
  payees: number;
}

export interface StellarMonitorClassTotal {
  wallets: number;
  transfers: number;
  usdc: string;
  usdcDisplay: string;
  transferSharePct: number;
  usdcSharePct: number;
  ofTransfers: number;
  ofUsdc: string;
}

export interface StellarResidualClass {
  key: string;
  label: string;
  transfers: number;
  usdc: string;
  usdcDisplay: string;
}

export interface StellarResidualSplit {
  label: string;
  note: string;
  priceSourceFile: string;
  classifiedFile: string;
  researchFile: string;
  listedPayees: number;
  noRefunds: boolean;
  refundsNote: string;
  total: {
    transfers: number;
    usdc: string;
    usdcDisplay: string;
  };
  classes: StellarResidualClass[];
}

export interface StellarNotAtListSeller {
  payee: string;
  host: string;
  hosts: string[];
  transfers: number;
  usdc: string;
  usdcDisplay: string;
  pagePrice: string;
  acceptPrice: string;
  acceptPrices: string[];
  note: string;
}

export interface StellarNotAtListSplit {
  label: string;
  note: string;
  acceptPriceSourceFile: string;
  pagePriceSourceFile: string;
  evidenceFile: string;
  researchFile: string;
  classifiedFile: string;
  senders: number;
  senderNote: string;
  total: {
    transfers: number;
    usdc: string;
    usdcDisplay: string;
  };
  pagePrice: {
    key: string;
    label: string;
    transfers: number;
    usdc: string;
    usdcDisplay: string;
    senders: number;
    sellers: StellarNotAtListSeller[];
  };
  unmatched: {
    key: string;
    label: string;
    transfers: number;
    usdc: string;
    usdcDisplay: string;
    senders: number;
    senderNote: string;
  };
}

export interface StellarReceiptsArtifact {
  schema: string;
  measuredOn: string;
  readAt: string;
  network: string;
  source: string;
  sourceFile: string;
  researchFile: string;
  usdcIssuer: string;
  usdcSac: string;
  method: string;
  totals: {
    transfers: number;
    usdc: string;
    usdcDisplay: string;
    distinctSenders: number;
    payees: number;
    from: string;
    to: string;
  };
  methods: {
    invokeHostFunction: number;
    classicPayment: number;
    classicPathPayment: number;
  };
  classicOnly: {
    transfers: number;
    usdc: string;
    distinctSenders: number;
    payeesWithUsdc: number;
    payeesZero: number;
    zeroPayees: string[];
    note: string;
    perPayee: {
      payee: string;
      hosts: string[];
      classicPaymentTransfers: number;
      classicPathPaymentTransfers: number;
      invokeHostFunctionTransfers: number;
    }[];
  };
  dominantSenders: StellarReceiptsSender[];
  topTwoSharePct: number;
  monitorClass: {
    label: string;
    note: string;
    wallets: StellarMonitorWallet[];
    topSix: StellarMonitorClassTotal;
    otherSenders: StellarMonitorClassTotal & { label: string };
  };
  residualSplit: StellarResidualSplit;
  notAtListSplit: StellarNotAtListSplit;
  payees: StellarReceiptsPayee[];
  copy: {
    headline: string;
    label: string;
    shortLabel: string;
    dominantSendersSentence: string;
    monitorClassSentence: string;
    demandCaveat: string;
    otherSendersSentence: string;
    residualSplitSentence: string;
    notAtListSplitSentence: string;
    classicOnlySentence: string;
    baseBeside: string;
  };
  evidence: {
    horizon: string;
    sourceFile: string;
    researchFile: string;
  };
}

export const STELLAR_RECEIPTS = RAW as unknown as StellarReceiptsArtifact;

const NOT_AT_LIST_NOTE = /^page \$\d+(?:\.\d+)? vs accept \$\d+(?:\.\d+)?(?: \/ \$\d+(?:\.\d+)?)*$/;

/** A decimal USDC string as integer micro-USDC; null for a missing or malformed value (never a guessed zero). */
export function stellarMicroUsdc(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value).trim();
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 1_000_000 + Number(`${fraction}000000`.slice(0, 6));
}

/** One not-at-list transfer with the two prices we hold for its host (R626). */
export interface NotAtListPriceInput {
  host: string;
  /** The USDC amount actually transferred, decimal string. */
  amountUsd: string;
  /** The observatory page price, when the page was captured. */
  pagePrice?: string | null;
  /** The host's 402 accept amounts, one per network, when a challenge was read. */
  acceptPrices?: string[];
}

export type NotAtListMatch = "page-price" | "accept-price" | "funding/undetermined";

export interface NotAtListClassifiedTransfer {
  host: string;
  amountUsd: string;
  match: NotAtListMatch;
  label: string;
  pagePrice: string | null;
  acceptPrice: string | null;
  acceptPrices: string[];
  /** True when the page price is not among the accept amounts we hold. */
  pageAcceptDisagree: boolean;
  /** `page $X vs accept $Y` when a disagreement is carried; null when page and accept agree (or one is missing). */
  note: string | null;
}

/**
 * Label one not-at-list transfer against the page price and the 402 accept prices (R626).
 *
 * The page price wins a tie because it is what the seller's own page advertises; an amount matching
 * only an accept is `accept-price`; an amount matching neither is `funding/undetermined`. Whenever the
 * page and the accept disagree, the row carries `page $X vs accept $Y` so the disagreement is never
 * shown as a single number.
 */
export function classifyNotAtListTransfer(input: NotAtListPriceInput): NotAtListClassifiedTransfer {
  const amount = stellarMicroUsdc(input.amountUsd);
  const pagePrice = input.pagePrice ?? null;
  const page = stellarMicroUsdc(pagePrice);
  const acceptPrices = [...new Set((input.acceptPrices ?? []).filter((value): value is string => Boolean(value)))];
  const accepts = acceptPrices.map((value) => ({ value, micros: stellarMicroUsdc(value) })).filter((row) => row.micros !== null);
  const pageAcceptDisagree = page !== null && accepts.length > 0 && !accepts.some((row) => row.micros === page);
  const matchedAccept = amount === null ? null : accepts.find((row) => row.micros === amount) ?? null;
  const match: NotAtListMatch =
    amount !== null && page !== null && amount === page ? "page-price" : matchedAccept ? "accept-price" : "funding/undetermined";
  const label =
    match === "page-price" ? "at the page price" : match === "accept-price" ? "at the 402 accept price" : "funding/undetermined";
  let note: string | null = null;
  if (pageAcceptDisagree && pagePrice !== null) {
    if (match === "page-price") note = `page $${pagePrice} vs accept $${acceptPrices.join(" / $")}`;
    else if (match === "accept-price" && matchedAccept) note = `page $${pagePrice} vs accept $${matchedAccept.value}`;
  }
  return {
    host: input.host,
    amountUsd: input.amountUsd,
    match,
    label,
    pagePrice,
    acceptPrice: matchedAccept?.value ?? null,
    acceptPrices,
    pageAcceptDisagree,
    note,
  };
}

/** Check already-classified rows: each label must match its amount, and a disagreement must carry its note. */
export function notAtListLabelProblems(rows: NotAtListClassifiedTransfer[]): string[] {
  const problems: string[] = [];
  for (const row of rows) {
    const who = `${row.host} ${row.amountUsd} USDC`;
    if (row.match === "page-price" && stellarMicroUsdc(row.amountUsd) !== stellarMicroUsdc(row.pagePrice)) {
      problems.push(`${who}: labelled at the page price but the amount is not the page price ${String(row.pagePrice)}`);
    }
    if (row.match === "accept-price" && !row.acceptPrices.some((price) => stellarMicroUsdc(price) === stellarMicroUsdc(row.amountUsd))) {
      problems.push(`${who}: labelled at the 402 accept price but the amount matches no accept we hold`);
    }
    if (row.match === "funding/undetermined" && row.label !== "funding/undetermined") {
      problems.push(`${who}: an unmatched transfer is not labelled funding/undetermined`);
    }
    if (row.pageAcceptDisagree && row.match !== "funding/undetermined") {
      if (!row.note) {
        problems.push(`${who}: the page/accept disagreement is carried without its note ("page $X vs accept $Y")`);
      } else if (!NOT_AT_LIST_NOTE.test(row.note)) {
        problems.push(`${who}: the note "${row.note}" is not of the form "page $X vs accept $Y"`);
      } else if (!row.note.startsWith(`page $${row.pagePrice} vs accept $`)) {
        problems.push(`${who}: the note "${row.note}" does not start from the page price ${String(row.pagePrice)}`);
      } else {
        const named = row.note.slice(`page $${row.pagePrice} vs accept $`.length).split(" / $");
        for (const price of named) {
          if (!row.acceptPrices.includes(price)) problems.push(`${who}: the note "${row.note}" names accept $${price}, which we do not hold`);
        }
      }
    }
  }
  return problems;
}

/** Classify a fixture and return what is wrong with the labels (empty = green). */
export function notAtListFixtureProblems(inputs: NotAtListPriceInput[]): string[] {
  return notAtListLabelProblems(inputs.map(classifyNotAtListTransfer));
}

/** Validate the split of the 40 not-at-list invokes (R626). A page/accept disagreement must carry its note. */
export function stellarNotAtListSplitProblems(split?: StellarNotAtListSplit): string[] {
  const problems: string[] = [];
  if (!split || !split.total || !split.pagePrice || !split.unmatched) return ["notAtListSplit is missing"];
  const { total, pagePrice, unmatched } = split;
  if (pagePrice.transfers + unmatched.transfers !== total.transfers) {
    problems.push("notAtListSplit page-price + unmatched transfers do not sum to the not-at-list total");
  }
  if (pagePrice.transfers > 0) {
    const sellers = pagePrice.sellers ?? [];
    if (sellers.length === 0) problems.push("notAtListSplit page-price transfers are carried without a seller row");
    for (const seller of sellers) {
      const note = String(seller?.note ?? "");
      const who = seller?.host ?? seller?.payee ?? "seller";
      if (!NOT_AT_LIST_NOTE.test(note)) {
        problems.push(`notAtListSplit page/accept disagreement for ${who} is carried without its note ("page $X vs accept $Y")`);
      } else if (!note.startsWith(`page $${seller?.pagePrice} vs accept $`)) {
        problems.push(`notAtListSplit page/accept note for ${who} does not match its page price ${String(seller?.pagePrice)}`);
      }
    }
    if (sellers.reduce((sum, seller) => sum + Number(seller?.transfers ?? 0), 0) !== pagePrice.transfers) {
      problems.push("notAtListSplit seller transfers do not sum to the page-price transfer count");
    }
  }
  if (unmatched.transfers > 0) {
    if (unmatched.label !== "funding/undetermined") problems.push("notAtListSplit unmatched class is not labelled funding/undetermined");
    if (
      !/unlabelled single-seller wallets/i.test(String(unmatched.senderNote ?? "")) &&
      !/unlabelled single-seller wallets/i.test(String(split.senderNote ?? ""))
    ) {
      problems.push("notAtListSplit unmatched class does not say unlabelled single-seller wallets");
    }
  }
  return problems;
}

/** Structural and copy problems on the committed artifact (empty = green). Used by tests and the render guard. */
export function stellarReceiptsProblems(artifact: StellarReceiptsArtifact = STELLAR_RECEIPTS): string[] {
  const problems: string[] = [];
  if (artifact?.schema !== "stellar-receipts/1") problems.push(`schema is ${String(artifact?.schema)}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(artifact?.measuredOn ?? "")) problems.push("measuredOn is not a date");
  const t = artifact?.totals;
  if (!t || !Number.isInteger(t.transfers) || t.transfers <= 0) problems.push("totals.transfers is not a positive integer");
  if (!t || !Number.isInteger(t.distinctSenders) || t.distinctSenders <= 0) problems.push("totals.distinctSenders is not a positive integer");
  if (!t || !Number.isInteger(t.payees) || t.payees <= 0) problems.push("totals.payees is not a positive integer");
  if (!t || typeof t.usdcDisplay !== "string" || t.usdcDisplay === "") problems.push("totals.usdcDisplay is missing");
  if (!artifact?.copy?.headline?.includes("Stellar is used but early")) problems.push("copy.headline is missing the 'Stellar is used but early' line");
  if (artifact?.copy?.label !== "USDC receipts on Stellar, not a paid-call count") problems.push("copy.label is not the required label");
  if (artifact?.copy?.shortLabel !== "receipts, not paid calls") problems.push("copy.shortLabel is not 'receipts, not paid calls'");
  if ((artifact?.dominantSenders?.length ?? 0) !== 2) problems.push("artifact does not name two dominant senders");
  if (artifact?.classicOnly?.payeesZero + artifact?.classicOnly?.payeesWithUsdc !== t?.payees) {
    problems.push("classic-only payee split does not sum to the payee count");
  }
  if (artifact?.methods?.invokeHostFunction + artifact?.methods?.classicPayment + artifact?.methods?.classicPathPayment !== t?.transfers) {
    problems.push("method split does not sum to the transfer count");
  }
  const mc = artifact?.monitorClass;
  if ((mc?.wallets?.length ?? 0) !== 6) problems.push("monitorClass does not carry six wallets");
  if (mc?.topSix?.transfers !== 1197 || mc?.topSix?.usdcDisplay !== "6.6106") problems.push("monitorClass topSix is not 1,197 transfers / 6.6106 USDC");
  if (mc?.topSix?.transferSharePct !== 93.7 || mc?.topSix?.usdcSharePct !== 34.5) problems.push("monitorClass topSix shares are not 93.7% / 34.5%");
  if (mc?.topSix?.ofTransfers !== 1278 || mc?.topSix?.ofUsdc !== "19.1732") problems.push("monitorClass topSix does not carry the 1,278 / 19.1732 total");
  if (mc?.otherSenders?.label !== "other senders") problems.push("monitorClass residual is not labelled other senders");
  if (mc?.otherSenders?.transfers !== 81 || mc?.otherSenders?.usdcDisplay !== "12.5626") problems.push("monitorClass otherSenders is not 81 transfers / 12.5626 USDC");
  if (mc?.topSix?.transfers + mc?.otherSenders?.transfers !== t?.transfers) {
    problems.push("monitor class split does not sum to the transfer count");
  }
  for (const short of ["GCEOU7BS…", "GCKTH26V…"]) {
    const wallet = mc?.wallets?.find((row) => row.shortAddress === short);
    if (wallet?.kind !== "monitor") problems.push(`${short} is not labelled a monitor`);
  }
  if (!/not\s+demand\s+without\s+the\s+monitor\s+class/i.test(artifact?.copy?.demandCaveat ?? "")) {
    problems.push("copy.demandCaveat does not say the total is not demand without the monitor class");
  }
  const rs = artifact?.residualSplit;
  if (rs?.noRefunds !== true) problems.push("residualSplit does not record no refunds");
  if (!/no\s+refunds/i.test(rs?.refundsNote ?? "")) problems.push("residualSplit.refundsNote does not say no refunds");
  if (!/outbound/i.test(rs?.refundsNote ?? "")) problems.push("residualSplit.refundsNote does not say a refund would be outbound");
  if (rs?.total?.transfers !== 81 || rs?.total?.usdcDisplay !== "12.5626") {
    problems.push("residualSplit total is not 81 transfers / 12.5626 USDC");
  }
  if ((rs?.classes?.length ?? 0) !== 5) problems.push("residualSplit does not carry five classes");
  const wantResidualClasses = [
    ["invokeListedExternal", "invoke at a listed price", 26, "0.132"],
    ["invokeNotListed", "invoke not at list", 40, "7.065"],
    ["invokeListedSelf", "invoke self", 4, "0.013"],
    ["classicExternal", "classic external", 7, "2.917"],
    ["classicSelf", "classic self", 4, "2.436"],
  ] as const;
  wantResidualClasses.forEach(([key, label, transfers, usdcDisplay], index) => {
    const row = rs?.classes?.[index];
    if (row?.key !== key || row?.label !== label || row?.transfers !== transfers || row?.usdcDisplay !== usdcDisplay) {
      problems.push(`residualSplit class ${index + 1} is not ${transfers} ${label} / ${usdcDisplay} USDC`);
    }
  });
  if ((rs?.classes ?? []).reduce((sum, row) => sum + row.transfers, 0) !== mc?.otherSenders?.transfers) {
    problems.push("residualSplit classes do not sum to the other-senders transfer count");
  }
  if (!/residual\s+is\s+not\s+demand/i.test(artifact?.copy?.otherSendersSentence ?? "")) {
    problems.push("copy.otherSendersSentence does not say the residual is not demand");
  }
  if (!/no\s+refunds/i.test(artifact?.copy?.otherSendersSentence ?? "")) {
    problems.push("copy.otherSendersSentence does not say no refunds appear in the inbound data");
  }
  const nal = artifact?.notAtListSplit;
  if (nal?.senders !== 8 || !/unlabelled single-seller wallets/i.test(nal?.senderNote ?? "")) {
    problems.push("notAtListSplit does not record the 8 unlabelled single-seller wallets");
  }
  if (nal?.total?.transfers !== 40 || nal?.total?.usdcDisplay !== "7.065") {
    problems.push("notAtListSplit total is not 40 transfers / 7.065 USDC");
  }
  if (nal?.pagePrice?.transfers !== 9 || nal?.pagePrice?.usdcDisplay !== "4.010") {
    problems.push("notAtListSplit page price is not 9 transfers / 4.010 USDC");
  }
  if (nal?.unmatched?.label !== "funding/undetermined" || nal?.unmatched?.transfers !== 31 || nal?.unmatched?.usdcDisplay !== "3.055") {
    problems.push("notAtListSplit unmatched is not 31 funding/undetermined / 3.055 USDC");
  }
  const sellerNotes = (nal?.pagePrice?.sellers ?? []).map((seller) => seller?.note);
  if (!sellerNotes.includes("page $0.50 vs accept $19.99")) {
    problems.push("notAtListSplit does not carry the reel24 note 'page $0.50 vs accept $19.99'");
  }
  if (!sellerNotes.includes("page $0.01 vs accept $0.25")) {
    problems.push("notAtListSplit does not carry the helprentdanang note 'page $0.01 vs accept $0.25'");
  }
  problems.push(...stellarNotAtListSplitProblems(nal));
  if (!/26 \/ 0\.132 USDC/i.test(artifact?.copy?.notAtListSplitSentence ?? "")) {
    problems.push("copy.notAtListSplitSentence does not keep the at-listed-price 26 / 0.132 USDC figure");
  }
  problems.push(...stellarReceiptsCopyProblems(JSON.stringify(artifact), "artifact"));
  return problems;
}

/** Fail closed if the artifact has lost the required facts before rendering the public panel. */
export function assertStellarReceiptsPublishable(artifact: StellarReceiptsArtifact = STELLAR_RECEIPTS): void {
  const problems = stellarReceiptsProblems(artifact);
  if (problems.length > 0) throw new Error(`Stellar receipts artifact cannot be published: ${problems.join("; ")}`);
}

/** Copy guard for a rendered Stellar receipts surface, returning problems (empty = green). */
export function stellarReceiptsCopyProblems(text: string, label = "surface"): string[] {
  const value = String(text ?? "");
  const problems: string[] = [];
  const forbidden: [RegExp, string][] = [
    [/checked\s+box/i, "claims Stellar is a checked box"],
    [/\b(?:1,278|1278)\s+paid\s+calls?\b/i, "reads 1,278 transfers as 1,278 paid calls"],
    [/\b(?:1,278|1278)\s+(?:transfers|receipts)\s+are\s+[^.\n]{0,24}\bpaid\s+calls?\b/i, "reads transfers as paid calls"],
    [/\btransfers?\s+are\s+\d[\d,]*\s+paid\s+calls?\b/i, "reads transfers as paid calls"],
    [/stellar\s+demand\s+(?:equals|is|matched)\s+base\s+demand/i, "claims Stellar demand equals Base demand"],
    [/\bequals\s+base\s+demand\b/i, "claims Stellar demand equals Base demand"],
    [/\b(?:1,278|1278)\s+(?:transfers?|receipts?)\s+(?:is|are|=|as)\s+(?:market\s+)?demand\b/i, "quotes the 1,278 total as demand"],
    [/\bstellar\s+demand\s*(?:=|:|is|equals)\s*(?:1,278|1278|19\.17)/i, "quotes the Stellar total as demand"],
    [/\b(?:1,278|1278)\s+transfers?\s+(?:of|as|are)\s+(?:market\s+)?demand\b/i, "quotes the 1,278 transfers as demand"],
    [/\bdemand\s*(?:=|is|:)\s*(?:1,278|1278|19\.17)/i, "quotes the Stellar total as demand"],
    [/\b19\.17\s+USDC\s+(?:of|is|as)\s+(?:market\s+)?demand\b/i, "quotes 19.17 USDC as demand"],
    [/\bresidual\b[^.\n]{0,60}\b(?:is|are|=|:)\s+(?:market\s+)?demand\b/i, "quotes the Stellar residual as demand"],
    [/\bresidual\b[^.\n]{0,80}\bas\s+(?:market\s+)?demand\b/i, "quotes the Stellar residual as demand"],
    [/\b81\s+(?:transfers?|receipts?)\s+(?:is|are|=|as)\s+(?:market\s+)?demand\b/i, "quotes the 81 residual transfers as demand"],
    [/\b12\.5626\s+USDC\s+(?:of|is|as)\s+(?:market\s+)?demand\b/i, "quotes the 12.5626 residual USDC as demand"],
    [/\bdemand\s*(?:=|is|:)\s*(?:81|12\.5626)\b/i, "quotes the Stellar residual as demand"],
    [/\b(?:31|40)\s+(?:transfers?|receipts?)\s+(?:is|are|=|as)\s+(?:market\s+)?demand\b/i, "quotes the not-at-list transfers as demand"],
    [/\b(?:3\.055|4\.01)\s+USDC\s+(?:of|is|as)\s+(?:market\s+)?demand\b/i, "quotes the not-at-list USDC as demand"],
    [/\b(?:funding\/undetermined|not[- ]at[- ]list|page[- ]price)\b[^.\n]{0,60}\b(?:is|are|=|:)\s+(?:market\s+)?demand\b/i, "quotes the not-at-list split as demand"],
    [/\b(?:includes?|including)\b[^.\n]{0,40}\brefunds?\b/i, "claims refunds appear in the inbound data"],
  ];
  for (const [pattern, message] of forbidden) {
    if (pattern.test(value)) problems.push(`${label}: ${message}`);
  }
  for (const [pattern, message] of [
    [/Stellar is used but early/i, "missing the 'Stellar is used but early' line"],
    [/receipts,\s*not paid calls/i, "missing the 'receipts, not paid calls' label"],
    [/USDC receipts on Stellar,\s*not a paid-call count/i, "missing the 'USDC receipts on Stellar, not a paid-call count' label"],
    [/asset_balance_changes/i, "missing Horizon asset_balance_changes"],
    [/invoke_host_function/i, "missing Soroban invoke_host_function"],
    [/vet402[^.\n]{0,80}\bmonitor\b/i, "does not label vet402 as a monitor"],
    [/Lumi[^.\n]{0,80}\bmonitor\b/i, "does not label Lumi Trades as a monitor"],
    [/1,197\s+(?:of|\/)\s+1,278\s+transfers/i, "missing the top-six 1,197 of 1,278 transfer figure"],
    [/93\.7\s*%/, "missing the top-six 93.7% transfer share"],
    [/6\.6106\s+(?:of|\/)\s+19\.1732\s+USDC/i, "missing the top-six 6.6106 of 19.1732 USDC figure"],
    [/34\.5\s*%/, "missing the top-six 34.5% USDC share"],
    [/not\s+demand\s+without\s+the\s+monitor\s+class/i, "does not say the total is not demand without the monitor class"],
    [/other\s+senders/i, "does not label the residual as other senders"],
    [/invoke at a listed price/i, "missing the residual class 'invoke at a listed price'"],
    [/invoke not at list/i, "missing the residual class 'invoke not at list'"],
    [/invoke self/i, "missing the residual class 'invoke self'"],
    [/classic external/i, "missing the residual class 'classic external'"],
    [/classic self/i, "missing the residual class 'classic self'"],
    [/residual\s+is\s+not\s+demand/i, "does not say the residual is not demand"],
    [/no\s+refunds/i, "does not say no refunds appear in the inbound data"],
  ] as [RegExp, string][]) {
    if (!pattern.test(value)) problems.push(`${label}: ${message}`);
  }
  return problems;
}

export function formatStellarCount(value: number): string {
  return value.toLocaleString("en-US");
}

export function formatStellarUsd(value: string): string {
  return `${value} USDC`;
}

export function stellarShortAddress(address: string): string {
  return address.length > 8 ? `${address.slice(0, 8)}…` : address;
}
