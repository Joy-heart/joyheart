-- REVIEW ONLY. Do not run against production until approved.
-- Does not enable member_discovery.
-- Does not change RLS row rules, age gates, photo moderation, or blocks.
--
-- Adds an optional broad region and two owner-only RPCs:
--   joyheart_submit_profile_for_review() moves only the caller's complete draft
--   to pending_review. It never publishes. member_discovery is not enabled.
--   joyheart_discovery_launch_open() returns the existing flag, nothing else
--
-- Rollback:
--   drop function if exists public.joyheart_submit_profile_for_review();
--   drop function if exists public.joyheart_discovery_launch_open();
--   Recreate joyheart_discover_candidates from 20261110100000 without region,
--   then: alter table public.profiles drop column if exists region;

alter table public.profiles
  add column if not exists region text;

alter table public.profiles
  drop constraint if exists profiles_region_check;

alter table public.profiles
  add constraint profiles_region_check
  check (region is null or (char_length(btrim(region)) between 1 and 80));

comment on column public.profiles.region is
  'Optional broad region, state or county chosen by the member. Never an address or coordinate.';

grant select (region) on table public.profiles to authenticated;
grant update (region) on table public.profiles to authenticated;

create or replace function public.joyheart_discovery_launch_open()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.joyheart_discovery_is_open();
$$;

alter function public.joyheart_discovery_launch_open() owner to postgres;
revoke all on function public.joyheart_discovery_launch_open() from public, anon;
grant execute on function public.joyheart_discovery_launch_open() to authenticated;

comment on function public.joyheart_discovery_launch_open() is
  'Returns only whether the global discovery gate is open. It does not enable the gate or return member data.';

create or replace function public.joyheart_submit_profile_for_review()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_status text;
  v_updated integer;
begin
  -- No target argument. auth.uid() is the only profile this function can change.
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from auth.users account
    where account.id = v_actor
      and account.email_confirmed_at is not null
      and account.deleted_at is null
      and (account.banned_until is null or account.banned_until <= pg_catalog.now())
  ) then
    raise exception 'Verify your email and use an active account before submitting' using errcode = '42501';
  end if;

  select p.publication_status
    into v_status
  from public.profiles p
  where p.user_id = v_actor
  for update;

  if v_status is null then
    raise exception 'Save your profile details first' using errcode = 'P0001';
  end if;
  -- Already published or already submitted: return the current status.
  -- This function never writes published. Staff publication is
  -- joyheart_publish_member_profile, which still rejects members and
  -- moderators. joyheart_guard_profile_write still rejects publication
  -- changes made as the authenticated role.
  if v_status = 'published' or v_status = 'pending_review' then
    return v_status;
  end if;
  if v_status <> 'draft' then
    raise exception 'This profile cannot be submitted' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.profiles p
    join public.profile_private pp on pp.user_id = p.user_id
    where p.user_id = v_actor
      and char_length(btrim(p.display_name)) between 2 and 60
      and char_length(btrim(p.country)) between 2 and 80
      and char_length(btrim(p.gender)) between 1 and 40
      and char_length(btrim(p.seeking)) between 1 and 40
      and char_length(btrim(p.relationship_intention)) between 2 and 80
      and p.age between 18 and 120
      and pp.date_of_birth <= (current_date - interval '18 years')::date
      and pp.date_of_birth > (current_date - interval '121 years')::date
  ) then
    raise exception 'Required profile details are incomplete' using errcode = 'P0001';
  end if;

  -- A qualifying upload is pending or approved. Rejected and removed photos
  -- do not qualify. Pending is not approved and does not make the member
  -- discoverable; joyheart_is_match_eligible still requires approved.
  if not exists (
    select 1
    from public.profile_photos ph
    where ph.user_id = v_actor
      and ph.moderation_status in ('pending', 'approved')
  ) then
    raise exception 'Upload a photo before submitting your profile' using errcode = 'P0001';
  end if;

  if not exists (
    select 1
    from public.member_personality_answers a
    where a.user_id = v_actor
      and pg_catalog.jsonb_typeof(a.answers) = 'object'
      and a.answers ?& array['communication', 'weekend', 'conflict', 'values', 'affection', 'pace']
      and pg_catalog.jsonb_typeof(a.answers -> 'communication') = 'string'
      and pg_catalog.jsonb_typeof(a.answers -> 'weekend') = 'string'
      and pg_catalog.jsonb_typeof(a.answers -> 'conflict') = 'string'
      and pg_catalog.jsonb_typeof(a.answers -> 'values') = 'string'
      and pg_catalog.jsonb_typeof(a.answers -> 'affection') = 'string'
      and pg_catalog.jsonb_typeof(a.answers -> 'pace') = 'string'
      and char_length(btrim(a.answers ->> 'communication')) between 1 and 80
      and char_length(btrim(a.answers ->> 'weekend')) between 1 and 80
      and char_length(btrim(a.answers ->> 'conflict')) between 1 and 80
      and char_length(btrim(a.answers ->> 'values')) between 1 and 80
      and char_length(btrim(a.answers ->> 'affection')) between 1 and 80
      and char_length(btrim(a.answers ->> 'pace')) between 1 and 80
  ) then
    raise exception 'Complete the compatibility questions before submitting' using errcode = 'P0001';
  end if;

  update public.profiles
  set publication_status = 'pending_review',
      updated_at = pg_catalog.now()
  where user_id = v_actor
    and publication_status = 'draft';

  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'This profile cannot be submitted' using errcode = '42501';
  end if;

  return 'pending_review';
end;
$$;

alter function public.joyheart_submit_profile_for_review() owner to postgres;
revoke all on function public.joyheart_submit_profile_for_review() from public, anon;
grant execute on function public.joyheart_submit_profile_for_review() to authenticated;

comment on function public.joyheart_submit_profile_for_review() is
  'Owner may move only their own complete draft to pending_review. Requires a confirmed email, an account that is not deleted or banned, profile fields, an adult private date of birth, a pending or approved photo, and all six compatibility answers. It never publishes a profile. Rejected photos do not qualify.';

-- Return type changes require a drop. Compare with 20261110100000 before replacing.
-- Preserved from that production function, unchanged:
--   auth.uid() required; empty result when private.joyheart_discovery_is_open() is false
--   empty result unless private.joyheart_is_match_eligible(actor) and discovery_enabled
--   actor row filtered by user_id = auth.uid()
--   private.joyheart_can_discover_pair, which still enforces mutual age, country,
--   intention, gender/seeking, blocks, existing interactions, candidate passes,
--   and existing matches, and itself requires the global flag to be open
--   security definer, search_path '', owner postgres
--   execute granted only to authenticated; public and anon revoked
--   public wrapper remains security invoker
-- Not changed: member_discovery stays at its existing value. This migration
-- does not insert or update private.joyheart_feature_flags.
-- Added return column: profiles.region, the member-chosen broad region only.
-- Not returned: date of birth, personality answers, email, storage paths,
-- addresses, or coordinates.
-- ISO names let a saved preference of "Kenya" match a profile stored as KE.
-- The table is private. It contains no coordinates or addresses.
create table if not exists private.joyheart_iso_countries (
  code text primary key,
  name text not null
);
revoke all on table private.joyheart_iso_countries from public, anon, authenticated;
insert into private.joyheart_iso_countries(code, name) values
  ('AF', 'Afghanistan'),
  ('AX', 'Åland Islands'),
  ('AL', 'Albania'),
  ('DZ', 'Algeria'),
  ('AS', 'American Samoa'),
  ('AD', 'Andorra'),
  ('AO', 'Angola'),
  ('AI', 'Anguilla'),
  ('AQ', 'Antarctica'),
  ('AG', 'Antigua and Barbuda'),
  ('AR', 'Argentina'),
  ('AM', 'Armenia'),
  ('AW', 'Aruba'),
  ('AU', 'Australia'),
  ('AT', 'Austria'),
  ('AZ', 'Azerbaijan'),
  ('BS', 'Bahamas'),
  ('BH', 'Bahrain'),
  ('BD', 'Bangladesh'),
  ('BB', 'Barbados'),
  ('BY', 'Belarus'),
  ('BE', 'Belgium'),
  ('BZ', 'Belize'),
  ('BJ', 'Benin'),
  ('BM', 'Bermuda'),
  ('BT', 'Bhutan'),
  ('BO', 'Bolivia, Plurinational State of'),
  ('BQ', 'Bonaire, Sint Eustatius and Saba'),
  ('BA', 'Bosnia and Herzegovina'),
  ('BW', 'Botswana'),
  ('BV', 'Bouvet Island'),
  ('BR', 'Brazil'),
  ('IO', 'British Indian Ocean Territory'),
  ('BN', 'Brunei Darussalam'),
  ('BG', 'Bulgaria'),
  ('BF', 'Burkina Faso'),
  ('BI', 'Burundi'),
  ('CV', 'Cabo Verde'),
  ('KH', 'Cambodia'),
  ('CM', 'Cameroon'),
  ('CA', 'Canada'),
  ('KY', 'Cayman Islands'),
  ('CF', 'Central African Republic'),
  ('TD', 'Chad'),
  ('CL', 'Chile'),
  ('CN', 'China'),
  ('CX', 'Christmas Island'),
  ('CC', 'Cocos (Keeling) Islands'),
  ('CO', 'Colombia'),
  ('KM', 'Comoros'),
  ('CG', 'Congo'),
  ('CD', 'Congo, Democratic Republic of the'),
  ('CK', 'Cook Islands'),
  ('CR', 'Costa Rica'),
  ('CI', 'Côte d''Ivoire'),
  ('HR', 'Croatia'),
  ('CU', 'Cuba'),
  ('CW', 'Curaçao'),
  ('CY', 'Cyprus'),
  ('CZ', 'Czechia'),
  ('DK', 'Denmark'),
  ('DJ', 'Djibouti'),
  ('DM', 'Dominica'),
  ('DO', 'Dominican Republic'),
  ('EC', 'Ecuador'),
  ('EG', 'Egypt'),
  ('SV', 'El Salvador'),
  ('GQ', 'Equatorial Guinea'),
  ('ER', 'Eritrea'),
  ('EE', 'Estonia'),
  ('SZ', 'Eswatini'),
  ('ET', 'Ethiopia'),
  ('FK', 'Falkland Islands (Malvinas)'),
  ('FO', 'Faroe Islands'),
  ('FJ', 'Fiji'),
  ('FI', 'Finland'),
  ('FR', 'France'),
  ('GF', 'French Guiana'),
  ('PF', 'French Polynesia'),
  ('TF', 'French Southern Territories'),
  ('GA', 'Gabon'),
  ('GM', 'Gambia'),
  ('GE', 'Georgia'),
  ('DE', 'Germany'),
  ('GH', 'Ghana'),
  ('GI', 'Gibraltar'),
  ('GR', 'Greece'),
  ('GL', 'Greenland'),
  ('GD', 'Grenada'),
  ('GP', 'Guadeloupe'),
  ('GU', 'Guam'),
  ('GT', 'Guatemala'),
  ('GG', 'Guernsey'),
  ('GN', 'Guinea'),
  ('GW', 'Guinea-Bissau'),
  ('GY', 'Guyana'),
  ('HT', 'Haiti'),
  ('HM', 'Heard Island and McDonald Islands'),
  ('VA', 'Holy See'),
  ('HN', 'Honduras'),
  ('HK', 'Hong Kong'),
  ('HU', 'Hungary'),
  ('IS', 'Iceland'),
  ('IN', 'India'),
  ('ID', 'Indonesia'),
  ('IR', 'Iran, Islamic Republic of'),
  ('IQ', 'Iraq'),
  ('IE', 'Ireland'),
  ('IM', 'Isle of Man'),
  ('IL', 'Israel'),
  ('IT', 'Italy'),
  ('JM', 'Jamaica'),
  ('JP', 'Japan'),
  ('JE', 'Jersey'),
  ('JO', 'Jordan'),
  ('KZ', 'Kazakhstan'),
  ('KE', 'Kenya'),
  ('KI', 'Kiribati'),
  ('KP', 'Korea, Democratic People''s Republic of'),
  ('KR', 'Korea, Republic of'),
  ('KW', 'Kuwait'),
  ('KG', 'Kyrgyzstan'),
  ('LA', 'Lao People''s Democratic Republic'),
  ('LV', 'Latvia'),
  ('LB', 'Lebanon'),
  ('LS', 'Lesotho'),
  ('LR', 'Liberia'),
  ('LY', 'Libya'),
  ('LI', 'Liechtenstein'),
  ('LT', 'Lithuania'),
  ('LU', 'Luxembourg'),
  ('MO', 'Macao'),
  ('MG', 'Madagascar'),
  ('MW', 'Malawi'),
  ('MY', 'Malaysia'),
  ('MV', 'Maldives'),
  ('ML', 'Mali'),
  ('MT', 'Malta'),
  ('MH', 'Marshall Islands'),
  ('MQ', 'Martinique'),
  ('MR', 'Mauritania'),
  ('MU', 'Mauritius'),
  ('YT', 'Mayotte'),
  ('MX', 'Mexico'),
  ('FM', 'Micronesia, Federated States of'),
  ('MD', 'Moldova, Republic of'),
  ('MC', 'Monaco'),
  ('MN', 'Mongolia'),
  ('ME', 'Montenegro'),
  ('MS', 'Montserrat'),
  ('MA', 'Morocco'),
  ('MZ', 'Mozambique'),
  ('MM', 'Myanmar'),
  ('NA', 'Namibia'),
  ('NR', 'Nauru'),
  ('NP', 'Nepal'),
  ('NL', 'Netherlands, Kingdom of the'),
  ('NC', 'New Caledonia'),
  ('NZ', 'New Zealand'),
  ('NI', 'Nicaragua'),
  ('NE', 'Niger'),
  ('NG', 'Nigeria'),
  ('NU', 'Niue'),
  ('NF', 'Norfolk Island'),
  ('MK', 'North Macedonia'),
  ('MP', 'Northern Mariana Islands'),
  ('NO', 'Norway'),
  ('OM', 'Oman'),
  ('PK', 'Pakistan'),
  ('PW', 'Palau'),
  ('PS', 'Palestine, State of'),
  ('PA', 'Panama'),
  ('PG', 'Papua New Guinea'),
  ('PY', 'Paraguay'),
  ('PE', 'Peru'),
  ('PH', 'Philippines'),
  ('PN', 'Pitcairn'),
  ('PL', 'Poland'),
  ('PT', 'Portugal'),
  ('PR', 'Puerto Rico'),
  ('QA', 'Qatar'),
  ('RE', 'Réunion'),
  ('RO', 'Romania'),
  ('RU', 'Russian Federation'),
  ('RW', 'Rwanda'),
  ('BL', 'Saint Barthélemy'),
  ('SH', 'Saint Helena, Ascension and Tristan da Cunha'),
  ('KN', 'Saint Kitts and Nevis'),
  ('LC', 'Saint Lucia'),
  ('MF', 'Saint Martin (French part)'),
  ('PM', 'Saint Pierre and Miquelon'),
  ('VC', 'Saint Vincent and the Grenadines'),
  ('WS', 'Samoa'),
  ('SM', 'San Marino'),
  ('ST', 'Sao Tome and Principe'),
  ('SA', 'Saudi Arabia'),
  ('SN', 'Senegal'),
  ('RS', 'Serbia'),
  ('SC', 'Seychelles'),
  ('SL', 'Sierra Leone'),
  ('SG', 'Singapore'),
  ('SX', 'Sint Maarten (Dutch part)'),
  ('SK', 'Slovakia'),
  ('SI', 'Slovenia'),
  ('SB', 'Solomon Islands'),
  ('SO', 'Somalia'),
  ('ZA', 'South Africa'),
  ('GS', 'South Georgia and the South Sandwich Islands'),
  ('SS', 'South Sudan'),
  ('ES', 'Spain'),
  ('LK', 'Sri Lanka'),
  ('SD', 'Sudan'),
  ('SR', 'Suriname'),
  ('SJ', 'Svalbard and Jan Mayen'),
  ('SE', 'Sweden'),
  ('CH', 'Switzerland'),
  ('SY', 'Syrian Arab Republic'),
  ('TW', 'Taiwan, Province of China'),
  ('TJ', 'Tajikistan'),
  ('TZ', 'Tanzania, United Republic of'),
  ('TH', 'Thailand'),
  ('TL', 'Timor-Leste'),
  ('TG', 'Togo'),
  ('TK', 'Tokelau'),
  ('TO', 'Tonga'),
  ('TT', 'Trinidad and Tobago'),
  ('TN', 'Tunisia'),
  ('TR', 'Türkiye'),
  ('TM', 'Turkmenistan'),
  ('TC', 'Turks and Caicos Islands'),
  ('TV', 'Tuvalu'),
  ('UG', 'Uganda'),
  ('UA', 'Ukraine'),
  ('AE', 'United Arab Emirates'),
  ('GB', 'United Kingdom of Great Britain and Northern Ireland'),
  ('UM', 'United States Minor Outlying Islands'),
  ('US', 'United States of America'),
  ('UY', 'Uruguay'),
  ('UZ', 'Uzbekistan'),
  ('VU', 'Vanuatu'),
  ('VE', 'Venezuela, Bolivarian Republic of'),
  ('VN', 'Viet Nam'),
  ('VG', 'Virgin Islands (British)'),
  ('VI', 'Virgin Islands (U.S.)'),
  ('WF', 'Wallis and Futuna'),
  ('EH', 'Western Sahara'),
  ('YE', 'Yemen'),
  ('ZM', 'Zambia'),
  ('ZW', 'Zimbabwe')
on conflict (code) do update set name = excluded.name;

-- Common names that are not the official ISO catalogue entry.
-- These do not widen a preference: UK and United Kingdom both mean GB,
-- and USA and United States both mean US. They never match each other.
create table if not exists private.joyheart_country_aliases (
  alias text primary key,
  code text not null
);
revoke all on table private.joyheart_country_aliases from public, anon, authenticated;
insert into private.joyheart_country_aliases(alias, code) values
  ('united kingdom', 'GB'),
  ('uk', 'GB'),
  ('united states', 'US'),
  ('usa', 'US')
on conflict (alias) do update set code = excluded.code;

create or replace function private.joyheart_country_code(p_value text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_value is null or btrim(p_value) = '' then null
    else coalesce(
      (select country.code from private.joyheart_iso_countries country where country.code = upper(btrim(p_value))),
      (select alias.code from private.joyheart_country_aliases alias where alias.alias = lower(btrim(p_value))),
      case lower(btrim(p_value))
        when 'united kingdom' then 'GB'
        when 'uk' then 'GB'
        when 'united states' then 'US'
        when 'usa' then 'US'
        else null
      end,
      (select country.code from private.joyheart_iso_countries country where lower(country.name) = lower(btrim(p_value)) limit 1)
    )
  end;
$$;
alter function private.joyheart_country_code(text) owner to postgres;
revoke all on function private.joyheart_country_code(text) from public, anon, authenticated;

-- Same eligibility rules as 20261110100000. Only the country comparison now
-- treats an ISO code and its English name as the same country. An empty
-- preference list remains worldwide. Blocks, passes, matches, age, gender
-- and the launch flag are unchanged.
create or replace function private.joyheart_can_discover_pair(p_actor uuid, p_candidate uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
 select private.joyheart_discovery_is_open()
 and p_actor is not null and p_candidate is not null and p_actor <> p_candidate
 and private.joyheart_is_match_eligible(p_actor)
 and private.joyheart_is_match_eligible(p_candidate)
 and exists (
   select 1 from public.profiles a
   join public.profiles c on c.user_id = p_candidate
   join public.member_discovery_preferences ap on ap.user_id = a.user_id
   join public.member_discovery_preferences cp on cp.user_id = c.user_id
   where a.user_id = p_actor
   and ap.discovery_enabled is true and cp.discovery_enabled is true
   and c.age between ap.preferred_age_min and ap.preferred_age_max
   and a.age between cp.preferred_age_min and cp.preferred_age_max
   and (cardinality(ap.preferred_countries) = 0 or exists (
     select 1 from unnest(ap.preferred_countries) preference
     where private.joyheart_country_code(preference) is not null
       and private.joyheart_country_code(preference) = private.joyheart_country_code(c.country)
   ))
   and (cardinality(cp.preferred_countries) = 0 or exists (
     select 1 from unnest(cp.preferred_countries) preference
     where private.joyheart_country_code(preference) is not null
       and private.joyheart_country_code(preference) = private.joyheart_country_code(a.country)
   ))
   and (cardinality(ap.relationship_intentions) = 0 or c.relationship_intention = any(ap.relationship_intentions))
   and (cardinality(cp.relationship_intentions) = 0 or a.relationship_intention = any(cp.relationship_intentions))
   and private.joyheart_preference_accepts(a.seeking, c.gender)
   and private.joyheart_preference_accepts(c.seeking, a.gender)
   and not exists (select 1 from public.profile_blocks b where (b.blocker_id = p_actor and b.blocked_id = p_candidate) or (b.blocker_id = p_candidate and b.blocked_id = p_actor))
   and not exists (select 1 from public.profile_interactions i where i.actor_id = p_actor and i.target_id = p_candidate)
   and not exists (select 1 from public.profile_interactions i where i.actor_id = p_candidate and i.target_id = p_actor and i.action = 'pass')
   and not exists (select 1 from public.profile_matches m where m.member_low = least(p_actor, p_candidate) and m.member_high = greatest(p_actor, p_candidate))
 );
$$;
alter function private.joyheart_can_discover_pair(uuid, uuid) owner to postgres;
revoke all on function private.joyheart_can_discover_pair(uuid, uuid) from public, anon, authenticated;

do $deps$
declare
  v_unexpected text;
begin
  select string_agg(pg_catalog.pg_describe_object(d.classid, d.objid, d.objsubid), ', ')
    into v_unexpected
  from pg_catalog.pg_depend d
  join pg_catalog.pg_proc p on p.oid = d.refobjid
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private')
    and p.proname = 'joyheart_discover_candidates'
    and d.deptype = 'n'
    and d.classid = 'pg_proc'::regclass
    and not exists (
      select 1
      from pg_catalog.pg_proc caller
      where caller.oid = d.objid
        and caller.proname = 'joyheart_discover_candidates'
    );
  if v_unexpected is not null then
    raise exception 'Refusing to replace joyheart_discover_candidates; unexpected dependents: %', v_unexpected;
  end if;
end
$deps$;

-- The public wrapper depends on the private function, so drop the wrapper first.
drop function if exists public.joyheart_discover_candidates(integer, text, text, text);
drop function if exists public.joyheart_discover_candidates(integer);
drop function if exists private.joyheart_discover_candidates(integer, text, text, text);
drop function if exists private.joyheart_discover_candidates(integer);

create or replace function private.joyheart_discover_candidates(
  p_limit integer default 20,
  p_country text default '',
  p_region text default '',
  p_city text default ''
)
returns table(candidate_id uuid,display_name text,age smallint,country text,region text,city text,bio text,interests text[],relationship_intention text,compatibility_score integer,compatibility_reasons text[])
language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid:=auth.uid(); v_limit integer:=least(greatest(coalesce(p_limit,20),1),30);
begin
 if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.joyheart_discovery_is_open() then return; end if;
 if not private.joyheart_is_match_eligible(v_actor)
    or not exists(select 1 from public.member_discovery_preferences where user_id=v_actor and discovery_enabled is true) then return; end if;
 return query
 with actor as (
  select p.user_id,p.country,p.relationship_intention,p.interests,pa.answers
  from public.profiles p
  join public.member_discovery_preferences dp on dp.user_id=p.user_id
  left join public.member_personality_answers pa on pa.user_id=p.user_id
  where p.user_id=v_actor and dp.discovery_enabled is true
 ), candidates as (
  select c.user_id,c.display_name,c.age,c.country,c.region,c.city,c.bio,c.interests,c.relationship_intention,
   a.country actor_country,a.relationship_intention actor_intention,
   (select count(*)::int from unnest(coalesce(a.interests,'{}'::text[])) ai
    where exists(select 1 from unnest(coalesce(c.interests,'{}'::text[])) ci where lower(ci)=lower(ai))) shared_interests,
   (select count(*)::int from jsonb_each(coalesce(a.answers,'{}'::jsonb)) aa
    join jsonb_each(coalesce(ca.answers,'{}'::jsonb)) cc on aa.key=cc.key and aa.value=cc.value) shared_answers
  from actor a join public.profiles c on c.user_id<>a.user_id
  join public.member_discovery_preferences cp on cp.user_id=c.user_id
  left join public.member_personality_answers ca on ca.user_id=c.user_id
  where private.joyheart_can_discover_pair(a.user_id,c.user_id)
    and (
      btrim(coalesce(p_country, '')) = ''
      or private.joyheart_country_code(p_country) = private.joyheart_country_code(c.country)
    )
    and (
      btrim(coalesce(p_region, '')) = ''
      or position(lower(btrim(p_region)) in lower(coalesce(c.region, ''))) > 0
    )
    and (
      btrim(coalesce(p_city, '')) = ''
      or position(lower(btrim(p_city)) in lower(coalesce(c.city, ''))) > 0
    )
 ), scored as (
  select x.*,
   least(100,
    least(30,shared_interests*5)
    +least(30,shared_answers*5)
    +case when lower(x.country)=lower(x.actor_country) then 15 else 0 end
    +case when x.actor_intention=x.relationship_intention then 15 else 0 end
    +case when nullif(btrim(x.bio),'') is not null then 5 else 0 end
    +case when cardinality(coalesce(x.interests,'{}'::text[]))>=3 then 5 else 0 end
   )::int score
  from candidates x
 )
 select s.user_id,s.display_name,s.age,s.country,s.region,s.city,s.bio,s.interests,s.relationship_intention,s.score,
  array_remove(array[
   case when s.actor_intention=s.relationship_intention then 'You both want a '||lower(s.relationship_intention)||'.' end,
   case when s.shared_interests>0 then 'You share '||s.shared_interests::text||' interests.' end,
   case when s.shared_answers>0 then 'You gave similar answers to connection questions.' end,
   case when lower(s.country)=lower(s.actor_country) then 'You selected the same country.' end
  ],null)::text[]
 from scored s order by s.score desc,s.user_id limit v_limit;
end;
$$;

alter function private.joyheart_discover_candidates(integer, text, text, text) owner to postgres;
revoke all on function private.joyheart_discover_candidates(integer, text, text, text) from public, anon;
grant execute on function private.joyheart_discover_candidates(integer, text, text, text) to authenticated;

create or replace function public.joyheart_discover_candidates(
  p_limit integer default 20,
  p_country text default '',
  p_region text default '',
  p_city text default ''
)
returns table(candidate_id uuid,display_name text,age smallint,country text,region text,city text,bio text,interests text[],relationship_intention text,compatibility_score integer,compatibility_reasons text[])
language sql stable security invoker set search_path = '' as $$
  select * from private.joyheart_discover_candidates(p_limit, p_country, p_region, p_city);
$$;

revoke all on function public.joyheart_discover_candidates(integer, text, text, text) from public, anon;
grant execute on function public.joyheart_discover_candidates(integer, text, text, text) to authenticated;

comment on function public.joyheart_discover_candidates(integer, text, text, text) is
  'Returns capped public profile fields, including optional broad region, only when global discovery is explicitly enabled. Empty country, region and city arguments stay worldwide and are applied before the limit. Private preferences and answers are never returned.';
