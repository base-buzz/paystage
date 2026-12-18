import { Fragment } from "react";

/**
 * A long machine value (URL, hash, timestamp) with invisible break opportunities, so a narrow screen wraps it at a
 * separator instead of splitting a word in the middle. The rendered text is unchanged — `<wbr>` is a line-break hint,
 * not a character — so copy, links and screen readers still get the exact value.
 */
export function WrappedValue({ value, breakEvery = 0 }: { value: string; breakEvery?: number }) {
  if (breakEvery > 0) {
    const chunks: string[] = [];
    for (let i = 0; i < value.length; i += breakEvery) chunks.push(value.slice(i, i + breakEvery));
    return (
      <>
        {chunks.map((chunk, index) => (
          <Fragment key={index}>
            {chunk}
            {index < chunks.length - 1 ? <wbr /> : null}
          </Fragment>
        ))}
      </>
    );
  }

  const parts = value.split(/(?<=[/?&=_.-])/);
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={index}>
          {part}
          {index < parts.length - 1 ? <wbr /> : null}
        </Fragment>
      ))}
    </>
  );
}
