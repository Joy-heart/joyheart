# Supabase migration history reconciliation

This review branch restores the repository's migration filenames and source files to match the 19 migrations recorded by the live JoyHeart Supabase project.

## Filename corrections

Seven migration files were renamed so their 14-digit filename versions match the corresponding hosted migration versions. Their SQL contents were copied without modification. GitHub's branch comparison confirms all seven as renames with zero additions or deletions to their SQL contents.

## Four original hosted migrations restored

The original SQL was recovered directly from the live `supabase_migrations.schema_migrations.statements` arrays using read-only SQL. The following files now contain those exact recorded statements:

- `20261108180336_restrict_rls_auto_enable_execution.sql`
- `20261108180340_restrict_rls_auto_enable_function_execution.sql`
- `20261108180553_revoke_public_schema_default_api_grants.sql`
- `20261108180607_remove_remaining_default_object_privileges.sql`

The first two migrations contain duplicate EXECUTE revocations. Both are intentionally preserved because they are separate entries in the hosted migration history. The SQL files are restored source history; they have not been re-executed.

## Important PostgreSQL default-privilege limitation

These original migrations revoke privileges from the **public-schema-specific** defaults for objects created by `postgres`. PostgreSQL adds schema-specific defaults to global defaults; a schema-specific REVOKE does not cancel a privilege still granted by the global default.

A read-only inspection of the live database's `pg_default_acl` showed no global default-ACL override for `postgres`, and the public-schema default ACL entries contain only the owner role. Consequently, a newly created public function can still inherit PostgreSQL's global default EXECUTE privilege for PUBLIC unless that function's privileges are explicitly revoked or a separate global-default change is approved. This is not repaired by rewriting these historical migrations.

The existing public RPC functions inspected in the live database had explicit grants to their intended roles. Keep the global-default function-execution behavior as a separate security-review item; do not silently change historical SQL as part of migration-history restoration.

## Verification and safety

- The live Supabase migration history reports 19 versions.
- The review branch contains 19 SQL migration files with an exact version/name match to the live migration history.
- All four restored files were compared byte-for-byte with the SQL statements read from the live migration history.
- GitHub comparison confirms the seven filename-only corrections as renames with zero SQL content changes.
- The dedicated PostgreSQL 17 CI test applies the four historical migrations only to an isolated disposable database and checks their exact privilege scope.
- No SQL migration was applied to Supabase production by this branch.
- No production schema, data, grants, triggers, or permissions were changed.
- Do not reset or replay migrations against the production database as part of this reconciliation.
- This branch is for review. Merge and any deployment remain separate, explicit decisions.
