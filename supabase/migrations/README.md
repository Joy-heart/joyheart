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

## Verification and safety

- The live Supabase migration history reports 19 versions.
- The review branch now contains the four restored early migrations and the 15 later migration files, for 19 SQL migration files total.
- No SQL migration was applied to Supabase by this branch.
- No production schema, data, grants, triggers, or permissions were changed.
- Do not reset or replay migrations against the production database as part of this reconciliation.
- This branch is for review. Merge and any deployment remain separate, explicit decisions.
