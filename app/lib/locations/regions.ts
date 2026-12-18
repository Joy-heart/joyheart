import { isCountryCode } from "./countries.ts";

/** Official first-level regions for countries JoyHeart can offer as a list.
 * Countries not listed here still accept an optional free-text region.
 * No coordinates are stored.
 */
const REGIONS: Record<string, readonly string[]> = {
  KE: [
    "Baringo", "Bomet", "Bungoma", "Busia", "Elgeyo-Marakwet", "Embu", "Garissa",
    "Homa Bay", "Isiolo", "Kajiado", "Kakamega", "Kericho", "Kiambu", "Kilifi",
    "Kirinyaga", "Kisii", "Kisumu", "Kitui", "Kwale", "Laikipia", "Lamu", "Machakos",
    "Makueni", "Mandera", "Marsabit", "Meru", "Migori", "Mombasa", "Murang'a",
    "Nairobi", "Nakuru", "Nandi", "Narok", "Nyamira", "Nyandarua", "Nyeri", "Samburu",
    "Siaya", "Taita-Taveta", "Tana River", "Tharaka-Nithi", "Trans Nzoia", "Turkana",
    "Uasin Gishu", "Vihiga", "Wajir", "West Pokot",
  ],
  US: [
    "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut",
    "Delaware", "District of Columbia", "Florida", "Georgia", "Hawaii", "Idaho",
    "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky", "Louisiana", "Maine",
    "Maryland", "Massachusetts", "Michigan", "Minnesota", "Mississippi", "Missouri",
    "Montana", "Nebraska", "Nevada", "New Hampshire", "New Jersey", "New Mexico",
    "New York", "North Carolina", "North Dakota", "Ohio", "Oklahoma", "Oregon",
    "Pennsylvania", "Rhode Island", "South Carolina", "South Dakota", "Tennessee",
    "Texas", "Utah", "Vermont", "Virginia", "Washington", "West Virginia",
    "Wisconsin", "Wyoming",
  ],
  GB: ["England", "Scotland", "Wales", "Northern Ireland"],
  AU: [
    "Australian Capital Territory", "New South Wales", "Northern Territory",
    "Queensland", "South Australia", "Tasmania", "Victoria", "Western Australia",
  ],
  CA: [
    "Alberta", "British Columbia", "Manitoba", "New Brunswick",
    "Newfoundland and Labrador", "Northwest Territories", "Nova Scotia", "Nunavut",
    "Ontario", "Prince Edward Island", "Quebec", "Saskatchewan", "Yukon",
  ],
  ZA: [
    "Eastern Cape", "Free State", "Gauteng", "KwaZulu-Natal", "Limpopo",
    "Mpumalanga", "North West", "Northern Cape", "Western Cape",
  ],
};

const MAX_REGION_LENGTH = 80;

export function regionsForCountry(countryCode: string | null | undefined): readonly string[] {
  const code = String(countryCode ?? "").trim().toUpperCase();
  return REGIONS[code] ?? [];
}

export function hasRegionList(countryCode: string | null | undefined) {
  return regionsForCountry(countryCode).length > 0;
}

/** Empty is valid. A listed country must use a listed region when a list exists. */
export function validateRegion(countryCode: string, region: string | null | undefined): { ok: true; value: string | null } | { ok: false; message: string } {
  const trimmed = String(region ?? "").trim().replace(/\s+/g, " ");
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > MAX_REGION_LENGTH) {
    return { ok: false, message: "Region, state or county must be 80 characters or fewer." };
  }
  if (!isCountryCode(countryCode)) {
    return { ok: false, message: "Choose a country before adding a region." };
  }
  const list = regionsForCountry(countryCode);
  if (list.length > 0 && !list.some((item) => item.toLowerCase() === trimmed.toLowerCase())) {
    return { ok: false, message: "Choose a region, state or county from the list for this country." };
  }
  const canonical = list.find((item) => item.toLowerCase() === trimmed.toLowerCase()) ?? trimmed;
  return { ok: true, value: canonical };
}

export function regionMatches(stored: string | null | undefined, filter: string | null | undefined) {
  const wanted = String(filter ?? "").trim().toLowerCase();
  if (!wanted) return true;
  const value = String(stored ?? "").trim().toLowerCase();
  if (!value) return false;
  return value === wanted || value.includes(wanted);
}
