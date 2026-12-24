// No runtime imports: tests load this file directly with --experimental-strip-types.

/** The most rows the database API returns for one request, whatever the query asks for. */
export const API_PAGE_SIZE = 1000;

type Page<T, E> = { data: T[] | null; error: E | null };

/**
 * Reads every row of a query, page after page.
 *
 * 24.12.2026: the tracking table passed 1,000 records, and a query without a
 * range silently returns only the first 1,000. The rest looked like empty
 * cells, and tapping one failed because its record already existed. The query
 * must have a unique order (end it with id), or rows can move between pages.
 */
export async function fetchAllRows<T, E>(
  page: (from: number, to: number) => PromiseLike<Page<T, E>>,
  pageSize = API_PAGE_SIZE,
): Promise<Page<T, E>> {
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await page(from, from + pageSize - 1);
    if (error) return { data: null, error };
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < pageSize) return { data: rows, error: null };
  }
}
