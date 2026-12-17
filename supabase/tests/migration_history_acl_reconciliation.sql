-- Runs only in an isolated PostgreSQL CI database.
-- Verifies the exact four recovered historical migrations and their intended ACL effects.

DO $$
DECLARE
  role_name text;
  privilege_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'acl_probe']
  LOOP
    IF has_function_privilege(role_name, 'public.rls_auto_enable()', 'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected EXECUTE privilege on rls_auto_enable() for role %', role_name;
    END IF;
  END LOOP;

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

    IF has_function_privilege(role_name, 'public.acl_probe_function()', 'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected EXECUTE privilege on future public function for role %', role_name;
    END IF;
  END LOOP;

  IF NOT has_schema_privilege('anon', 'public', 'USAGE')
     OR NOT has_schema_privilege('authenticated', 'public', 'USAGE')
     OR NOT has_schema_privilege('service_role', 'public', 'USAGE') THEN
    RAISE EXCEPTION 'Migration unexpectedly removed public schema USAGE';
  END IF;
END;
$$;

SELECT 'PASS: function execution and future-object default ACLs are restricted; public schema USAGE remains intact.' AS result;
