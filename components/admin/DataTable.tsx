import { TableSkeleton } from "../ui/Skeleton";

export type Col<T> = { header: string; render: (row: T) => React.ReactNode };

export function DataTable<T extends { id: string }>({
  rows,
  cols,
  actions,
  loading = false,
  emptyMessage = "Nothing here yet",
}: {
  rows: T[];
  cols: Col<T>[];
  actions?: (row: T) => React.ReactNode;
  loading?: boolean;
  emptyMessage?: string;
}) {
  if (loading && !rows.length) {
    return <TableSkeleton rows={5} cols={cols.length + (actions ? 1 : 0)} />;
  }

  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {cols.map((c) => <th key={c.header}>{c.header}</th>)}
            {actions && <th>Actions</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              {cols.map((c) => <td key={c.header}>{c.render(r)}</td>)}
              {actions && <td className="whitespace-nowrap"><div className="flex flex-wrap items-center gap-1">{actions(r)}</div></td>}
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td className="p-8 text-center text-sm text-[var(--ink-soft)]" colSpan={cols.length + (actions ? 1 : 0)}>
                {emptyMessage}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
