# Supabase migration history reconciliation

This folder is being aligned with the migration versions recorded by the live JoyHeart Supabase project.

## Filename corrections

Seven migration files were renamed on the review branch so their 14-digit filename versions match the corresponding hosted migration versions. The SQL contents were copied without modification. These are filename-only corrections; they do not apply SQL to the database.

## Four hosted migrations whose SQL source is missing from this repository

The live project records these migrations, but no matching SQL files were found in the current `main` migration directory or in the checked repository branches:

- `20261108180336_restrict_rls_auto_enable_execution`
- `20261108180340_restrict_rls_auto_enable_function_execution`
- `20261108180553_revoke_public_schema_default_api_grants`
- `20261108180607_remove_remaining_default_object_privileges`

Their SQL cannot be recovered from the Supabase migration-history table, which stores version/name metadata rather than the original migration body. Do not create empty placeholder migrations or guess their contents. Recover the original SQL from the author/SQL editor history or reconstruct it from a verified schema-and-privilege review before treating this repository as a complete reproducible database history.

## Safety

- No migration was applied to Supabase by this branch.
- No production schema, data, grants, or triggers were changed.
- Do not run a database reset or assume this folder alone can reproduce the live database until the four missing migration sources are recovered and reviewed.
