import * as React from "react";

/**
 * shadcn's table primitives, without Tailwind.
 *
 * The console app has no Tailwind and no `components/ui`, so the shadcn source is reproduced here with `data-slot` attributes and the same
 * component API — `Table`, `TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell`, `TableCaption` — styled by explicit class names that
 * the page's own stylesheet owns. That keeps the part that matters (the API and the data-table contract) and drops the part that would require
 * adding a build system to an app serving four live properties.
 */
const Table = ({ className = "", containerClassName = "", ...props }: React.ComponentProps<"table"> & { containerClassName?: string }) => (
  <div data-slot="table-container" className={`table-container ${containerClassName}`}>
    <table data-slot="table" className={`table ${className}`} {...props} />
  </div>
);

const TableHeader = (props: React.ComponentProps<"thead">) => <thead data-slot="table-header" {...props} />;
const TableBody = (props: React.ComponentProps<"tbody">) => <tbody data-slot="table-body" {...props} />;
const TableFooter = (props: React.ComponentProps<"tfoot">) => <tfoot data-slot="table-footer" {...props} />;
const TableRow = (props: React.ComponentProps<"tr">) => <tr data-slot="table-row" {...props} />;
const TableHead = (props: React.ComponentProps<"th">) => <th data-slot="table-head" {...props} />;
const TableCell = (props: React.ComponentProps<"td">) => <td data-slot="table-cell" {...props} />;
const TableCaption = (props: React.ComponentProps<"caption">) => <caption data-slot="table-caption" {...props} />;

export { Table, TableHeader, TableBody, TableFooter, TableRow, TableHead, TableCell, TableCaption };
