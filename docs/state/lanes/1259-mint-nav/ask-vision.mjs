#!/usr/bin/env node
/**
 * Send one screenshot to an image-capable OpenGateway model and print its answer.
 *
 * `ask-model.mjs` is text-only; Rule 42 needs the pixels. This uses the same endpoint and key, with the
 * OpenAI-compatible `image_url` content part. The key is read from OPENGATEWAY_KEY and never printed.
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : (argv[i + 1] ?? fallback);
};
const image = flag("image");
const question = flag("question");
const models = (flag("models") ?? "google/gemini-3-flash-preview,z-ai/glm-5.3-flash-ultrafast").split(",").map((s) => s.trim()).filter(Boolean);
const key = process.env.OPENGATEWAY_KEY;
if (!image || !question) {
  console.error("usage: ask-vision.mjs --image <png> --question <text> [--models a,b]");
  process.exit(2);
}
if (!key) {
  console.error("ask-vision: OPENGATEWAY_KEY is unset");
  process.exit(2);
}

const encoded = readFileSync(image).toString("base64");
const dataUrl = `data:image/png;base64,${encoded}`;

async function ask(model) {
  const started = Date.now();
  try {
    const res = await fetch("https://apis.opengateway.ai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        max_tokens: Number(process.env.ASK_MODEL_MAX_TOKENS ?? 4000),
        messages: [
          {
            role: "system",
            content:
              "You review UI screenshots. Report only defects you can see, with their location. State uncertainty plainly. Do not invent defects and do not praise; if the image looks correct, say none.",
          },
          {
            role: "user",
            content: [
              { type: "text", text: question },
              { type: "image_url", image_url: { url: dataUrl } },
            ],
          },
        ],
      }),
    });
    const body = await res.json().catch(() => ({}));
    const text = body?.choices?.[0]?.message?.content?.trim();
    return {
      model,
      status: res.status,
      ms: Date.now() - started,
      image: basename(image),
      answer: text || `(no content — ${body?.error?.message ?? "empty response"})`,
      usage: body?.usage ?? null,
    };
  } catch (error) {
    return { model, status: 0, ms: Date.now() - started, image: basename(image), answer: `(request failed: ${String(error.message).slice(0, 160)})`, usage: null };
  }
}

const answers = [];
for (const model of models) answers.push(await ask(model));
for (const answer of answers) {
  console.log(`\n### ${answer.model} — HTTP ${answer.status} · ${answer.ms} ms · ${answer.image}${answer.usage ? ` · ${answer.usage.prompt_tokens}in/${answer.usage.completion_tokens}out` : ""}`);
  console.log(answer.answer);
}
const ok = answers.filter((answer) => answer.status === 200).length;
console.log(`\nask-vision: ${ok}/${answers.length} answered`);
