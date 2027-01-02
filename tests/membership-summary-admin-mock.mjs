export const membershipAdmin = { calls: 0, results: {}, errors: {}, throws: false, queries: [] };
export function createSupabaseAdminClient() {
  membershipAdmin.calls++;
  if (membershipAdmin.throws) throw new Error("service role unavailable");
  return {
    from(table) {
      const query = { table, filters: [], orders: [], range: null, result: membershipAdmin.results[table] ?? { data: [], error: null } };
      const chain = {
        select() { return chain; },
        eq(column, value) { query.filters.push([column, "eq", value]); return chain; },
        in(column, value) { query.filters.push([column, "in", value]); return chain; },
        is(column, value) { query.filters.push([column, "is", value]); return chain; },
        order(column, options) { query.orders.push([column, options]); return chain; },
        limit() { return chain; },
        range(from, to) { query.range = [from, to]; return chain; },
        maybeSingle() { membershipAdmin.queries.push(query); const configuredError = membershipAdmin.errors[table]; const error = typeof configuredError === "function" ? configuredError(query) : configuredError; return Promise.resolve({ data: query.result.data?.[0] ?? null, error: error ?? query.result.error ?? null }); },
        then(resolve, reject) { membershipAdmin.queries.push(query); const configuredError = membershipAdmin.errors[table]; const error = typeof configuredError === "function" ? configuredError(query) : configuredError; const rows = query.result.data ?? [];
          const data = query.range ? rows.slice(query.range[0], query.range[1] + 1) : rows;
          return Promise.resolve({ data, error: error ?? query.result.error ?? null }).then(resolve, reject); },
      };
      return chain;
    },
  };
}
