import { ImageResponse } from "next/og";

import { readBoard } from "@/lib/board";
import { sellersFromDirectory } from "@/lib/board-model";
import { CARD_MARK, cardText, type ShareCardText } from "@/lib/share-card";

/**
 * `GET /s/<host>.png` — one seller's standing, drawn as a 1200×630 Open Graph card (#606).
 *
 * The card is the distribution loop: a seller posts "#1 today" and the image links back to 402board.com. It is drawn
 * with `ImageResponse` from `next/og`, which ships inside Next 15 — no new dependency, and no rasteriser of our own.
 * It reads the same `readBoard()` the board page reads, so the card cannot disagree with the board at the moment it is
 * drawn; if the index is unreadable the card says so instead of drawing zeros.
 *
 * A card is a snapshot, not a ticker: `s-maxage=300` caches it for five minutes.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const WIDTH = 1200;
const HEIGHT = 630;
const INK = "#e8eefc";
const DIM = "#93a4c4";
const ACCENT = "#22d3ee";
const BG = "#05070c";

const CARD_HEADERS = {
  "cache-control": "public, max-age=300, s-maxage=300",
  "content-type": "image/png",
};

function stat(label: string, value: string, options: { fontSize?: number; maxWidth?: number; marginRight?: number } = {}) {
  const { fontSize = 40, maxWidth, marginRight = 64 } = options;
  const column = { display: "flex", flexDirection: "column", marginRight, ...(maxWidth ? { maxWidth } : {}) } as const;
  return (
    <div style={column}>
      <div style={{ display: "flex", fontSize: 20, letterSpacing: 2, color: DIM, textTransform: "uppercase" }}>{label}</div>
      <div style={{ display: "flex", fontSize, fontWeight: 700, marginTop: 6, lineHeight: 1.15, whiteSpace: "normal" }}>{value}</div>
    </div>
  );
}

function card(text: ShareCardText) {
  const headlineSize = text.ranked ? 150 : 84;
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        background: BG,
        color: INK,
        padding: "56px 64px",
        fontFamily: "sans-serif",
      }}
    >
      {/* The 402board mark: a drawn square, so the card needs no logo file or network read at render time. */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 72,
              height: 72,
              border: `3px solid ${ACCENT}`,
              borderRadius: 16,
              fontSize: 26,
              fontWeight: 800,
              color: ACCENT,
            }}
          >
            402
          </div>
          <div style={{ display: "flex", fontSize: 34, fontWeight: 700, marginLeft: 20 }}>{CARD_MARK}</div>
        </div>
        <div style={{ display: "flex", fontSize: 22, color: DIM }}>ranked by attributed settlements on Base</div>
      </div>

      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", fontSize: 44, color: DIM }}>{text.host}</div>
        <div
          style={{
            display: "flex",
            fontSize: headlineSize,
            fontWeight: 800,
            lineHeight: 1.02,
            marginTop: 10,
            color: text.ranked ? INK : ACCENT,
          }}
        >
          {text.headline}
        </div>
        <div style={{ display: "flex", fontSize: 30, color: DIM, marginTop: 18 }}>{text.detail}</div>
      </div>

      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", borderTop: `1px solid #1d2a3f`, paddingTop: 24 }}>
          {stat("24h settlements", text.settlements)}
          {stat("price band", text.price, { fontSize: 22, maxWidth: 430, marginRight: 40 })}
          {stat("board date", text.date)}
        </div>
        <div style={{ display: "flex", fontSize: 22, color: DIM, marginTop: 26 }}>402board.com · settlements, not HTTP calls</div>
      </div>
    </div>
  );
}

export async function GET(_request: Request, { params }: { params: Promise<{ host: string }> }) {
  const { host: raw } = await params;
  // `/s/<host>.png` — the extension is the format, not part of the name. Both forms answer, so a hand-typed URL works.
  const host = decodeURIComponent(raw ?? "")
    .replace(/\.png$/i, "")
    .trim()
    .toLowerCase()
    .slice(0, 253);

  const read = await readBoard();
  const { sellers } = sellersFromDirectory();
  const text = cardText(host || "unknown host", read, sellers);

  return new ImageResponse(card(text), {
    width: WIDTH,
    height: HEIGHT,
    headers: CARD_HEADERS,
  });
}
