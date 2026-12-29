/**
 * The one helper shadcn's components assume: join class names, dropping falsey entries.
 *
 * shadcn's own `cn` is `clsx` + `tailwind-merge`. `clsx` happens to be in the tree as a
 * transitive dependency of a charting library, so importing it directly would work today and
 * break on that library's next upgrade. The job is four lines, so it is written out with no
 * dependency of its own, and the name stays `cn` so shadcn component sources are a copy-paste.
 */
export type ClassValue = string | number | null | false | undefined | ClassValue[];

export function cn(...values: ClassValue[]): string {
  const out: string[] = [];
  for (const value of values) {
    if (value === null || value === undefined || value === false || value === "") continue;
    if (Array.isArray(value)) {
      const nested = cn(...value);
      if (nested) out.push(nested);
      continue;
    }
    out.push(String(value));
  }
  return out.join(" ");
}
