import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import "../../../landing.css";
import {
  DESIGN,
  IDEAS,
  getIdea,
  getSource,
  isTamMeasured,
  splitCompetitors,
  type Competitor,
} from "@/lib/business-ideas";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  // One page per committed idea, and nothing else: an unknown slug is a 404, not an empty page.
  return IDEAS.map((idea) => ({ idea: idea.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ idea: string }> }): Promise<Metadata> {
  const { idea: slug } = await params;
  const idea = getIdea(slug);
  return {
    title: idea ? `${idea.title} — business idea` : "Business idea",
    robots: { index: false, follow: false, nocache: true },
  };
}

function SourceLinks({ ids }: { ids: string[] }) {
  const sources = ids.map(getSource).filter((source): source is NonNullable<typeof source> => Boolean(source));
  if (sources.length === 0) return null;
  return (
    <span>
      {" "}
      See{" "}
      {sources.map((source, index) => (
        <span key={source.id}>
          {index > 0 ? ", " : ""}
          {source.url ? (
            <a href={source.url}>{source.name}</a>
          ) : (
            source.name
          )}{" "}
          ({source.checkedAt})
        </span>
      ))}
      .
    </span>
  );
}

function CompetitorList({ competitors }: { competitors: Competitor[] }) {
  return (
    <ul>
      {competitors.map((competitor) => (
        <li key={competitor.name}>
          <strong>{competitor.name}</strong> — {competitor.note}
          <br />
          Stated source: {competitor.statedSource ? <strong>{competitor.statedSource}</strong> : "none stated"}.
          <br />
          Claim stated at{" "}
          <a href={competitor.source ?? undefined}>{competitor.source}</a>, read {competitor.checkedAt}.
        </li>
      ))}
    </ul>
  );
}

export default async function IdeaPage({ params }: { params: Promise<{ idea: string }> }) {
  const { idea: slug } = await params;
  const idea = getIdea(slug);
  if (!idea) notFound();

  const { shown, omitted } = splitCompetitors(idea.competitors);
  const tam = idea.tam;
  const tamMeasured = isTamMeasured(tam);

  return (
    <main className="lp-wrap lp-prose">
      <p>
        <Link href="/backlog">← Back to the backlog</Link>
      </p>
      <p className="lp-note">
        Business idea · design dated {DESIGN.dated} · progress read {idea.progress.asOf}
      </p>

      <h1>{idea.title}</h1>
      <p>{idea.summary}</p>

      <section id="progress">
        <h2>Progress</h2>
        <p>{idea.progress.status}</p>
        <p className="lp-note">
          Basis: {idea.progress.basis} · as of {idea.progress.asOf}.
        </p>
      </section>

      <section id="tam">
        <h2>TAM</h2>
        <p>
          <strong>{tamMeasured && tam.value !== null ? `$${tam.value.toLocaleString("en-US")}` : "not measured"}</strong>
          {tamMeasured ? ` ${tam.unit}` : ""}
        </p>
        <p>{idea.tam.basis}</p>
        <p className="lp-note">
          Basis dated {idea.tam.date} · unit: {idea.tam.unit}.
        </p>
      </section>

      <section id="competitors">
        <h2>Competitors</h2>
        {shown.length > 0 ? (
          <CompetitorList competitors={shown} />
        ) : (
          <p>{idea.competitorsNote ?? "No competitor with a stated source is recorded."}</p>
        )}
        {shown.length > 0 && idea.competitorsNote ? <p className="lp-note">{idea.competitorsNote}</p> : null}
        {omitted.length > 0 ? (
          <p className="lp-note">
            {omitted.length} competitor{omitted.length === 1 ? "" : "s"} omitted: no source URL is recorded, so the claim
            cannot be shown.
          </p>
        ) : null}
      </section>

      <section id="data">
        <h2>Data</h2>
        <dl>
          <dt>Size</dt>
          <dd>
            {idea.data.size ?? (
              <>
                <strong>not measured</strong> — {idea.data.sizeReason}
              </>
            )}
          </dd>

          <dt>Licence</dt>
          <dd>
            {idea.data.licence ?? (
              <>
                <strong>not measured</strong> — {idea.data.licenceReason}
              </>
            )}
          </dd>

          <dt>Provenance</dt>
          <dd>
            {idea.data.provenance}
            <SourceLinks ids={idea.data.provenanceSourceIds} />
          </dd>

          <dt>Format</dt>
          <dd>{idea.data.format}</dd>

          <dt>Update cadence</dt>
          <dd>
            {idea.data.updateCadence ?? (
              <>
                <strong>not measured</strong> — {idea.data.updateCadenceReason}
              </>
            )}
          </dd>
        </dl>
        <p>
          All sources behind this page are listed, with what each is and when it was read, on{" "}
          <Link href="/backlog/sources">the sources table</Link>.
        </p>
      </section>
    </main>
  );
}
