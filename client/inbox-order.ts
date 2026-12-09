// The inbox list keeps its places while you read it (issue #90): a row already shown stays where it
// is when its ticket gets a newer event (its text and unread dot change in place), and a ticket new
// to the list comes in at the top. The list view keeps what is on screen still while that happens
// (inbox-list-view.tsx). The order goes back to newest first when the list is opened again, its tab
// changes, or "N new" is tapped. Kept per tab and set of shown hosts, for this app session, so the
// list, the open ticket's "next row" and the phone's archive-and-next agree.

// `previous`: the order shown so far (null: none yet). `current`: the keys newest first.
export function stableOrder(previous: readonly string[] | null, current: readonly string[]): string[] {
  if (!previous) return [...current];
  const present = new Set(current);
  const known = new Set(previous);
  return [...current.filter((key) => !known.has(key)), ...previous.filter((key) => present.has(key))];
}

const orders = new Map<string, string[]>();

// The rows in their kept order, remembering it. Idempotent, so calling it while rendering is safe.
export function keepOrder<Row extends { key: string }>(list: string, rows: readonly Row[], ready: boolean): Row[] {
  if (!ready) return [...rows];
  const order = stableOrder(orders.get(list) ?? null, rows.map((row) => row.key));
  orders.set(list, order);
  const byKey = new Map(rows.map((row) => [row.key, row]));
  return order.map((key) => byKey.get(key)!);
}

// Back to newest first, from the next render on.
export function resetOrder(list: string): void {
  orders.delete(list);
}
