export const staffBillingAdmin = { throws: false, errors: {}, calls: [] };
export function createSupabaseAdminClient() {
  if (staffBillingAdmin.throws) throw new Error("service role unavailable");
  return {
    from(table) {
      const query = { table, filters: [], orders: [] };
      staffBillingAdmin.calls.push(query);
      const chain = {
        select(columns, options) { query.columns = columns; query.options = options; return chain; },
        eq(column, value) { query.filters.push([column, value]); return chain; },
        order(column, options) { query.orders.push([column, options]); return chain; },
        then(resolve, reject) {
          const error = staffBillingAdmin.errors[table] ?? null;
          const data = table === "membership_plans" ? [
            { plan_key: "free", display_name: "Free", description: "Core features", is_active: true, display_order: 0 },
            { plan_key: "premium", display_name: "Premium", description: "Enhanced", is_active: false, display_order: 1 },
          ] : null;
          return Promise.resolve({ data, count: table === "membership_prices" ? 0 : 4, error }).then(resolve, reject);
        },
      };
      return chain;
    },
  };
}
