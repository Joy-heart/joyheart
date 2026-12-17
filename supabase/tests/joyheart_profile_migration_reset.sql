-- Clears synthetic rows between migration tests. Does not change functions or policies.
truncate table
  public.profile_publication_reviews,
  public.profile_photos,
  public.profile_private,
  public.member_personality_answers,
  public.member_discovery_preferences,
  public.profile_interactions,
  public.profile_blocks,
  public.profile_matches,
  public.profiles,
  public.staff_roles,
  auth.users;
update private.joyheart_feature_flags set enabled = false where flag_key = 'member_discovery';
select set_config('request.jwt.claim.sub', '', false);
reset role;
