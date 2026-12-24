/**
 * The conversation-author-population guard (#1948, R842).
 *
 * R842 measured the x402 payment conversation over the top-20 seller handles (R770): 20 seller handles,
 * 88 posts, 65 payment-topic mentions — 55 from infrastructure/platform sellers, 10 from application
 * sellers, 0 from buyers. The sample has no buyer accounts, so a "conversation" figure is seller/
 * infrastructure content, never the market's voice.
 *
 * A block that quotes a conversation figure must name its author population: the top-20 seller handles
 * and the R770 study that selected them. This module is pure so the rule can be fixture-tested.
 */

/** The population phrase a conversation figure must carry. */
const AUTHOR_POPULATION = /(?:top[- ]20 seller handles|20 seller handles|top[- ]20 sellers)/i;

/** The study that defined the population. */
const AUTHOR_STUDY = /\bR770\b/i;

/** Why a block is treated as a conversation figure rather than ordinary prose. */
const CONVERSATION = /\bconversation\b/i;
const FIGURE = /\b\d[\d,]*(?:\.\d+)?\b/;
const TOPIC = /\b(?:mentions?|posts?|payments?|sellers?|infrastructure|application|buyers?|handles?|x402)\b/i;

/** Strip // and block comments from TS/TSX source so a comment is never published copy. */
export function stripCodeComments(text) {
  return String(text ?? "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
}

/** Split markdown/source text into prose blocks on blank lines, skipping fenced code. */
export function proseBlocks(text) {
  const out = [];
  let current = [];
  let inFence = false;
  const flush = () => {
    const block = current.join("\n").trim();
    if (block) out.push(block);
    current = [];
  };
  for (const line of String(text ?? "").split("\n")) {
    if (/^\s*```/.test(line)) {
      flush();
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (line.trim() === "") flush();
    else current.push(line);
  }
  flush();
  return out;
}

export function isConversationFigure(block) {
  return CONVERSATION.test(block) && FIGURE.test(block) && TOPIC.test(block);
}

export function namesAuthorPopulation(block) {
  return AUTHOR_POPULATION.test(block) && AUTHOR_STUDY.test(block);
}

/** Conversation figures whose block does not name the author population (top-20 seller handles, R770). */
export function findUnlabelledConversationFigures(file, text, { code = false } = {}) {
  const body = code ? stripCodeComments(text) : String(text ?? "");
  const problems = [];
  for (const block of proseBlocks(body)) {
    if (!isConversationFigure(block)) continue;
    if (namesAuthorPopulation(block)) continue;
    problems.push({ file, block: block.replace(/\s+/g, " ").slice(0, 180) });
  }
  return problems;
}

export function scanConversationFigures(file, text, options = {}) {
  const code = options.code ?? /\.(?:ts|tsx|js|mjs)$/.test(file);
  return findUnlabelledConversationFigures(file, text, { code });
}

/** Re-derive R842's split from the committed artifact and check the note against it. */
export function auditConversationArtifact(artifact, noteText) {
  const problems = [];
  const fail = (message) => problems.push(message);

  if (!artifact || typeof artifact !== "object") {
    return ["the conversation-population artifact is unreadable"];
  }
  if (artifact.schema !== "paystage-conversation-population/v1") {
    fail(`artifact schema is ${String(artifact.schema)}, expected paystage-conversation-population/v1`);
  }
  if (artifact.marketVoice !== false) fail("artifact must state marketVoice: false");
  if (artifact.label !== "seller/infrastructure content") fail(`artifact label is ${String(artifact.label)}, expected seller/infrastructure content`);

  const handles = Array.isArray(artifact.handles) ? artifact.handles : [];
  if (handles.length !== 20) fail(`artifact carries ${handles.length} handles, expected 20 (top-20 seller handles)`);
  if (handles.some((row) => row?.sellerOwned !== true)) fail("every handle in the top-20 seller population must be sellerOwned: true");
  const payments = handles.reduce((sum, row) => sum + (Number(row?.payments) || 0), 0);
  const agents = handles.reduce((sum, row) => sum + (Number(row?.agents) || 0), 0);
  const posts = handles.reduce((sum, row) => sum + (Number(row?.posts) || 0), 0);
  if (payments !== 65) fail(`artifact handles sum to ${payments} payment mentions, expected 65`);
  if (agents !== 122) fail(`artifact handles sum to ${agents} agent mentions, expected 122`);
  if (posts !== 88) fail(`artifact handles sum to ${posts} posts, expected 88`);

  const classes = artifact.classes ?? {};
  const infra = classes.infrastructure ?? {};
  const app = classes.application ?? {};
  const buyers = classes.buyers ?? {};
  const infraSum = (infra.handles ?? []).reduce((sum, row) => sum + (Number(row?.paymentMentions) || 0), 0);
  const appSum = (app.handles ?? []).reduce((sum, row) => sum + (Number(row?.paymentMentions) || 0), 0);
  const buyerSum = (buyers.handles ?? []).reduce((sum, row) => sum + (Number(row?.paymentMentions) || 0), 0);
  if (infra.paymentMentions !== 55 || infraSum !== 55) fail(`infrastructure class is ${String(infra.paymentMentions)}/${infraSum}, expected 55`);
  if (app.paymentMentions !== 10 || appSum !== 10) fail(`application class is ${String(app.paymentMentions)}/${appSum}, expected 10`);
  if (buyers.paymentMentions !== 0 || buyerSum !== 0) fail(`buyers class is ${String(buyers.paymentMentions)}/${buyerSum}, expected 0`);
  if (infraSum + appSum + buyerSum !== payments) {
    fail(`class payment mentions ${infraSum + appSum + buyerSum} do not sum to the handle total ${payments}`);
  }

  const note = String(noteText ?? "");
  for (const [phrase, why] of [
    ["seller/infrastructure content", "the note must label the content seller/infrastructure content"],
    ["top-20 seller handles", "the note must name its author population as the top-20 seller handles"],
    ["R770", "the note must cite R770 for the author population"],
    ["55 of 65", "the note must quote 55 of 65 payment mentions from infrastructure sellers"],
    ["10", "the note must quote the 10 application-seller payment mentions"],
    ["0", "the note must quote 0 buyer payment mentions"],
    ["not the market's voice", "the note must say the figure is not the market's voice"],
  ]) {
    if (!note.includes(phrase)) fail(`note is missing "${phrase}" — ${why}`);
  }
  if (!/infrastructure/i.test(note) || !/application/i.test(note) || !/buyers?/i.test(note)) {
    fail("note must name the infrastructure, application and buyer classes");
  }
  return problems;
}
