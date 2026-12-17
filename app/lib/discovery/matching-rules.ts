/** Pure mirror of server matching rules for tests. The database remains the authority. */

export type MemberFixture = {
  id: string;
  emailConfirmed: boolean;
  age: number;
  published: boolean;
  approvedPhoto: boolean;
  gender: string;
  seeking: string;
  country: string;
  region: string | null;
  city: string | null;
  intention: string;
  discoveryEnabled: boolean;
  ageMin: number;
  ageMax: number;
  preferredCountries: string[];
  preferredIntentions: string[];
};

export type PairContext = {
  launchOpen: boolean;
  blocks: Array<[string, string]>;
  likes: Array<[string, string]>;
  passes: Array<[string, string]>;
};

function seekingAccepts(seeking: string, gender: string) {
  const want = seeking.trim().toLowerCase();
  const who = gender.trim().toLowerCase();
  if (want === "everyone") return ["man", "woman", "non-binary", "prefer not to say"].includes(who);
  if (want === "men") return who === "man";
  if (want === "women") return who === "woman";
  return false;
}

export function memberEligible(member: MemberFixture) {
  return member.emailConfirmed
    && member.age >= 18
    && member.age <= 120
    && member.published
    && member.approvedPhoto;
}

function countryAllowed(preferred: string[], country: string) {
  if (preferred.length === 0) return true;
  const value = country.trim().toLowerCase();
  return preferred.some((item) => item.trim().toLowerCase() === value);
}

export function canDiscoverPair(actor: MemberFixture, candidate: MemberFixture, ctx: PairContext) {
  if (!ctx.launchOpen) return false;
  if (actor.id === candidate.id) return false;
  if (!memberEligible(actor) || !memberEligible(candidate)) return false;
  if (!actor.discoveryEnabled || !candidate.discoveryEnabled) return false;
  if (candidate.age < actor.ageMin || candidate.age > actor.ageMax) return false;
  if (actor.age < candidate.ageMin || actor.age > candidate.ageMax) return false;
  if (!countryAllowed(actor.preferredCountries, candidate.country)) return false;
  if (!countryAllowed(candidate.preferredCountries, actor.country)) return false;
  if (actor.preferredIntentions.length > 0 && !actor.preferredIntentions.includes(candidate.intention)) return false;
  if (candidate.preferredIntentions.length > 0 && !candidate.preferredIntentions.includes(actor.intention)) return false;
  if (!seekingAccepts(actor.seeking, candidate.gender)) return false;
  if (!seekingAccepts(candidate.seeking, actor.gender)) return false;
  const blocked = ctx.blocks.some(([a, b]) =>
    (a === actor.id && b === candidate.id) || (a === candidate.id && b === actor.id));
  if (blocked) return false;
  if (ctx.likes.some(([a, b]) => a === actor.id && b === candidate.id)) return false;
  if (ctx.passes.some(([a, b]) => a === actor.id && b === candidate.id)) return false;
  if (ctx.passes.some(([a, b]) => a === candidate.id && b === actor.id)) return false;
  return true;
}

/** A match is created only when both likes exist and the pair is still eligible. */
export function mutualLikeCreatesMatch(actor: MemberFixture, candidate: MemberFixture, ctx: PairContext, actorLikes: boolean, candidateLikes: boolean) {
  if (!actorLikes || !candidateLikes) return false;
  const withoutExistingLikes: PairContext = {
    ...ctx,
    likes: ctx.likes.filter(([a, b]) => !((a === actor.id && b === candidate.id) || (a === candidate.id && b === actor.id))),
  };
  return canDiscoverPair(actor, candidate, withoutExistingLikes) && canDiscoverPair(candidate, actor, withoutExistingLikes);
}
