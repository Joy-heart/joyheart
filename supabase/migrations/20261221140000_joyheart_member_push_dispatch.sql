-- Secure asynchronous dispatch of new member notifications to the private push sender.
-- The URL and dispatch token are stored in Supabase Vault, never in this migration.
create extension if not exists pg_net with schema net;

create or replace function private.joyheart_dispatch_member_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project_url text;
  v_dispatch_secret text;
begin
  select decrypted_secret into v_project_url
  from vault.decrypted_secrets
  where name = 'joyheart_project_url'
  limit 1;

  select decrypted_secret into v_dispatch_secret
  from vault.decrypted_secrets
  where name = 'joyheart_push_dispatch_secret'
  limit 1;

  -- Safe no-op until the operator has configured both Vault secrets.
  if v_project_url is null or v_dispatch_secret is null then
    return new;
  end if;

  perform net.http_post(
    url := pg_catalog.rtrim(v_project_url, '/') || '/functions/v1/joyheart-send-push',
    headers := pg_catalog.jsonb_build_object(
      'Content-Type', 'application/json',
      'x-joyheart-dispatch-secret', v_dispatch_secret
    ),
    body := pg_catalog.jsonb_build_object('notification_id', new.id),
    timeout_milliseconds := 5000
  );

  return new;
end;
$$;

alter function private.joyheart_dispatch_member_push() owner to postgres;
revoke all on function private.joyheart_dispatch_member_push() from public, anon, authenticated;

drop trigger if exists member_notifications_dispatch_push on public.member_notifications;
create trigger member_notifications_dispatch_push
  after insert on public.member_notifications
  for each row execute function private.joyheart_dispatch_member_push();
