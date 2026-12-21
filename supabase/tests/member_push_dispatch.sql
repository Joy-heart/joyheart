\set ON_ERROR_STOP on
-- Use a non-participant sender for these fixture messages so the message
-- notification trigger does not create rows that this dispatch test inserts
-- explicitly. This keeps the test independent of notification mute state.
insert into public.messages(id, conversation_id, sender_id) values
  ('30000000-0000-4000-8000-000000000003',
   '20000000-0000-4000-8000-000000000001',
   '00000000-0000-4000-8000-000000000099'),
  ('30000000-0000-4000-8000-000000000004',
   '20000000-0000-4000-8000-000000000001',
   '00000000-0000-4000-8000-000000000099'),
  ('30000000-0000-4000-8000-000000000005',
   '20000000-0000-4000-8000-000000000001',
   '00000000-0000-4000-8000-000000000099');

-- Missing Vault values must never cause an outbound request.
insert into public.member_notifications
  (id, recipient_id, actor_id, message_id, conversation_id, kind, title)
values
  ('40000000-0000-4000-8000-000000000001',
   '00000000-0000-4000-8000-000000000002',
   '00000000-0000-4000-8000-000000000001',
   '30000000-0000-4000-8000-000000000003',
   '20000000-0000-4000-8000-000000000001',
   'message', 'New message');
do $$
begin
  if exists (select 1 from net.test_http_requests) then
    raise exception 'dispatch must not call pg_net without Vault secrets';
  end if;
end $$;

-- Malformed URL and a weak secret must also fail closed.
insert into vault.test_secrets(name, decrypted_secret) values
  ('joyheart_project_url', 'https://attacker.example'),
  ('joyheart_push_dispatch_secret', 'short');
insert into public.member_notifications
  (id, recipient_id, actor_id, message_id, conversation_id, kind, title)
values
  ('40000000-0000-4000-8000-000000000003',
   '00000000-0000-4000-8000-000000000002',
   '00000000-0000-4000-8000-000000000001',
   '30000000-0000-4000-8000-000000000005',
   '20000000-0000-4000-8000-000000000001',
   'message', 'New message');
do $$
begin
  if exists (select 1 from net.test_http_requests) then
    raise exception 'dispatch must reject untrusted project URLs and weak secrets';
  end if;
end $$;

update vault.test_secrets
set decrypted_secret = case name
  when 'joyheart_project_url' then 'https://quiyoobztyzebocqttoa.supabase.co'
  when 'joyheart_push_dispatch_secret' then 'test-only-dispatch-secret-value-which-is-long-enough'
end
where name in ('joyheart_project_url', 'joyheart_push_dispatch_secret');

insert into public.member_notifications
  (id, recipient_id, actor_id, message_id, conversation_id, kind, title)
values
  ('40000000-0000-4000-8000-000000000002',
   '00000000-0000-4000-8000-000000000002',
   '00000000-0000-4000-8000-000000000001',
   '30000000-0000-4000-8000-000000000004',
   '20000000-0000-4000-8000-000000000001',
   'message', 'New message');

do $$
begin
  if (select count(*) from net.test_http_requests) <> 1 then
    raise exception 'configured dispatch must create exactly one HTTP request';
  end if;
  if not exists (
    select 1 from net.test_http_requests
    where url = 'https://quiyoobztyzebocqttoa.supabase.co/functions/v1/joyheart-send-push'
      and headers->>'x-joyheart-dispatch-secret' = 'test-only-dispatch-secret-value-which-is-long-enough'
      and body->>'notification_id' = '40000000-0000-4000-8000-000000000002'
      and timeout_milliseconds = 5000
  ) then
    raise exception 'dispatch request URL, secret header, body, or timeout is incorrect';
  end if;
  if has_function_privilege('authenticated', 'private.joyheart_dispatch_member_push()', 'EXECUTE') then
    raise exception 'authenticated users must not execute the dispatch trigger function';
  end if;
end $$;
