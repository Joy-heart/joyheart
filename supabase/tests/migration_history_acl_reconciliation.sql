-- Runs only in an isolated PostgreSQL CI database.
-- Verifies the exact four recovered historical migrations and their actual ACL scope.
-- Per-schema default privileges do not cancel PostgreSQL's global default EXECUTE grant.

DO $$
DECLARE
  role_name text;
  privilege_name text;
BEGIN
  -- The internal event-trigger handler must not be callable by API roles or PUBLIC.
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'acl_probe']
  LOOP
    IF has_function_privilege(role_name, 'public.rls_auto_enable()', 'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected EXECUTE privilege on rls_auto_enable() for role %', role_name;
    END IF;
  END LOOP;

  -- The schema-specific default ACLs must not grant future public objects to API roles or PUBLIC.
  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE d.defaclrole = 'postgres'::regrole
      AND d.defaclnamespace = 'public'::regnamespace
      AND d.defaclobjtype IN ('r', 'S', 'f')
      AND a.grantee IN (
        0,
        'anon'::regrole::oid,
        'authenticated'::regrole::oid,
        'service_role'::regrole::oid
      )
  ) THEN
    RAISE EXCEPTION 'Unexpected PUBLIC/API-role grant remains in public schema-specific default ACLs';
  END IF;

  -- Tables and sequences created later must not be readable/writable by API roles or PUBLIC.
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'acl_probe']
  LOOP
    FOREACH privilege_name IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']
    LOOP
      IF has_table_privilege(role_name, 'public.acl_probe_table', privilege_name) THEN
        RAISE EXCEPTION 'Unexpected % privilege on future public table for role %', privilege_name, role_name;
      END IF;
    END LOOP;

    FOREACH privilege_name IN ARRAY ARRAY['USAGE', 'SELECT']
    LOOP
      IF has_sequence_privilege(role_name, 'public.acl_probe_table_id_seq', privilege_name) THEN
        RAISE EXCEPTION 'Unexpected % privilege on future public sequence for role %', privilege_name, role_name;
      END IF;
    END LOOP;
  END LOOP;

  -- PostgreSQL's global default still grants EXECUTE to PUBLIC. The four recovered
  -- migrations only revoke schema-specific defaults, so this inherited grant is expected.
  IF NOT has_function_privilege('anon', 'public.acl_probe_function()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.acl_probe_function()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.acl_probe_function()', 'EXECUTE')
     OR NOT has_function_privilege('acl_probe', 'public.acl_probe_function()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Expected PostgreSQL global default PUBLIC EXECUTE grant was not present';
  END IF;

  -- These migrations must not revoke public schema USAGE.
  IF NOT has_schema_privilege('anon', 'public', 'USAGE')
     OR NOT has_schema_privilege('authenticated', 'public', 'USAGE')
     OR NOT has_schema_privilege('service_role', 'public', 'USAGE') THEN
    RAISE EXCEPTION 'Migration unexpectedly removed public schema USAGE';
  END IF;
END;
$$;

SELECT 'PASS: recovered migration ACL scope verified; global default function EXECUTE limitation is explicitly preserved.' AS result;
