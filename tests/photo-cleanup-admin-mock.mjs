export const cleanupAdmin = {
  calls: 0,
  removed: [],
  folders: [],
  objects: [],
  rows: [],
};

export function createSupabaseAdminClient() {
  cleanupAdmin.calls += 1;
  return {
    storage: {
      from() {
        return {
          async list(path) {
            return { data: path ? cleanupAdmin.objects : cleanupAdmin.folders, error: null };
          },
          async remove(paths) {
            cleanupAdmin.removed.push(...paths);
            return { error: null };
          },
        };
      },
    },
    from() {
      return {
        select() {
          return {
            in() {
              return Promise.resolve({ data: cleanupAdmin.rows, error: null });
            },
          };
        },
      };
    },
  };
}
