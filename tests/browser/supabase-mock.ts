const MEMBER_ID = "11111111-1111-4111-8111-111111111111";
const STORAGE_KEY = "joyheart-mock-db-v1";

type Row = Record<string, unknown>;
type Db = {
  profile: Row | null;
  answers: Row | null;
  photos: Row[];
  calls: Array<{ name: string; args?: unknown }>;
};

function blank(): Db {
  return { profile: null, answers: null, photos: [], calls: [] };
}

function readDb(): Db {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "");
    if (parsed && typeof parsed === "object") return { ...blank(), ...parsed };
  } catch { /* A fresh page starts from an empty mock database. */ }
  return blank();
}

function writeDb(db: Db) {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  (window as unknown as { __joyheartMock?: Db }).__joyheartMock = db;
}

function scenario() {
  return new URLSearchParams(window.location.search).get("scenario") || "profile";
}

const savedAnswers = {
  communication: "A thoughtful conversation",
  weekend: "Quiet time and recharging",
  conflict: "Talk it through calmly",
  values: "Trust and honesty",
  affection: "Words and encouragement",
  pace: "Slow and intentional",
};

const candidates = [
  {
    candidate_id: "22222222-2222-4222-8222-222222222222",
    display_name: "Leo",
    age: 31,
    country: "US",
    region: "California",
    city: "Los Angeles",
    bio: "A calm evening and a good conversation.",
    interests: ["Music"],
    relationship_intention: "Serious relationship",
    compatibility_score: 82,
    compatibility_reasons: ["You both prefer a serious relationship."],
  },
  {
    candidate_id: "33333333-3333-4333-8333-333333333333",
    display_name: "Amina",
    age: 29,
    country: "KE",
    region: "Kisii",
    city: "Kisii",
    bio: "Family, music and long walks.",
    interests: ["Family"],
    relationship_intention: "Serious relationship",
    compatibility_score: 80,
    compatibility_reasons: ["You share a broad region preference."],
  },
];

function discoveryView() {
  return scenario().startsWith("discovery");
}

function from(table: string) {
  const query: { op: "select" | "insert" | "update"; values?: Row; filters: Array<[string, unknown]> } = { op: "select", filters: [] };
  const run = async () => {
    const db = readDb();
    db.calls.push({ name: `${table}.${query.op}`, args: { filters: query.filters } });
    writeDb(db);
    if (table === "profiles") {
      if (query.op === "select") {
        const id = String(query.filters.find(([column]) => column === "user_id")?.[1] ?? "");
        if (!db.profile || (id && db.profile.user_id !== id)) return { data: null, error: null };
        return { data: { user_id: db.profile.user_id }, error: null };
      }
      if (query.op === "insert") {
        if (new URLSearchParams(window.location.search).get("failProfile") === "1") {
          writeDb(db);
          return { data: null, error: { message: "permission denied" } };
        }
        db.profile = { ...query.values, publication_status: "draft" };
        writeDb(db);
        return { data: null, error: null };
      }
      if (query.op === "update" && new URLSearchParams(window.location.search).get("failProfile") === "1") {
        writeDb(db);
        return { data: null, error: { message: "permission denied" } };
      }
      db.profile = { ...(db.profile ?? {}), ...query.values, publication_status: db.profile?.publication_status ?? "draft" };
      writeDb(db);
      return { data: null, error: null };
    }
    if (table === "member_personality_answers") {
      const id = String(query.filters.find(([column]) => column === "user_id")?.[1] ?? "");
      if (!db.answers || db.answers.user_id !== id) return { data: null, error: null };
      return { data: db.answers, error: null };
    }
    if (table === "profile_photos") {
      const id = String(query.filters.find(([column]) => column === "user_id")?.[1] ?? "");
      const rows = db.photos.filter((photo) => !id || photo.user_id === id);
      return { data: rows, error: null };
    }
    return { data: null, error: null };
  };
  const builder = {
    select() { return builder; },
    insert(values: Row) { query.op = "insert"; query.values = values; return builder; },
    update(values: Row) { query.op = "update"; query.values = values; return builder; },
    eq(column: string, value: unknown) { query.filters.push([column, value]); return builder; },
    order() { return builder; },
    maybeSingle() { return run(); },
    then(onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) {
      return run().then(onFulfilled, onRejected);
    },
  };
  return builder;
}

export const supabase = {
  auth: {
    async getUser() {
      return {
        data: { user: { id: MEMBER_ID, email: "member@example.com", email_confirmed_at: "2026-01-01T00:00:00.000Z" } },
        error: null,
      };
    },
  },
  storage: {
    from() {
      return { async createSignedUrl() { return { data: null, error: { message: "preview disabled in the mock" } }; } };
    },
  },
  from,
  async rpc(name: string, args?: Record<string, unknown>) {
    const db = readDb();
    db.calls.push({ name, args });
    if (name === "joyheart_save_member_compatibility_settings") {
      if (new URLSearchParams(window.location.search).get("failSave") === "1") {
        writeDb(db);
        return { data: null, error: { message: "save failed" } };
      }
      db.answers = { user_id: MEMBER_ID, answers: args?.p_answers };
      writeDb(db);
      return { data: null, error: null };
    }
    if (name === "joyheart_get_own_profile_private_settings") {
      writeDb(db);
      return {
        data: { publication_status: discoveryView() ? "published" : (db.profile?.publication_status ?? "draft") },
        error: null,
      };
    }
    if (name === "joyheart_discovery_launch_open") {
      writeDb(db);
      return { data: scenario() !== "discovery-closed", error: null };
    }
    if (name === "joyheart_discover_candidates") {
      writeDb(db);
      if (scenario() === "discovery-closed") return { data: [], error: null };
      const country = String(args?.p_country ?? "").trim().toLowerCase();
      const region = String(args?.p_region ?? "").trim().toLowerCase();
      const city = String(args?.p_city ?? "").trim().toLowerCase();
      const blocked = new Set(db.calls.filter((call) => call.name === "joyheart_block_member").map((call) => String((call.args as { p_target_id?: string } | undefined)?.p_target_id ?? "")));
      const passed = new Set(db.calls.filter((call) => call.name === "joyheart_record_interaction" && (call.args as { p_action?: string } | undefined)?.p_action === "pass").map((call) => String((call.args as { p_target_id?: string }).p_target_id ?? "")));
      return {
        data: candidates.filter((candidate) => {
          if (blocked.has(candidate.candidate_id) || passed.has(candidate.candidate_id)) return false;
          if (country && !`${candidate.country} ${candidate.country === "KE" ? "kenya" : ""} ${candidate.country === "US" ? "united states" : ""}`.toLowerCase().includes(country)) return false;
          if (region && !candidate.region.toLowerCase().includes(region)) return false;
          if (city && !candidate.city.toLowerCase().includes(city)) return false;
          return true;
        }),
        error: null,
      };
    }
    if (name === "joyheart_record_interaction" || name === "joyheart_block_member") {
      writeDb(db);
      return { data: { matched: false }, error: null };
    }
    if (name === "joyheart_submit_profile_for_review") {
      const force = new URLSearchParams(window.location.search).get("forceSubmit");
      if (force === "not_ready") {
        writeDb(db);
        return { data: "not_ready", error: null };
      }
      const hasApproved = db.photos.some((photo) => photo.moderation_status === "approved");
      const hasPending = db.photos.some((photo) => photo.moderation_status === "pending");
      if (hasApproved) {
        if (db.profile) db.profile.publication_status = "published";
        writeDb(db);
        return { data: "published", error: null };
      }
      if (hasPending) {
        // Profile stays draft; photo moderation is still pending.
        writeDb(db);
        return { data: "photo_pending", error: null };
      }
      writeDb(db);
      return { data: "pending_review", error: null };
    }
    writeDb(db);
    return { data: null, error: null };
  },
};

if (discoveryView() && !readDb().profile) {
  const db = readDb();
  db.profile = { user_id: MEMBER_ID, publication_status: "published" };
  db.photos = [{
    user_id: MEMBER_ID,
    id: "photo-approved",
    storage_path: "own/approved",
    mime_type: "image/jpeg",
    file_size_bytes: 1200,
    moderation_status: "approved",
    created_at: "2026-12-01T00:00:00.000Z",
  }];
  db.answers = { user_id: MEMBER_ID, answers: savedAnswers };
  writeDb(db);
}

writeDb(readDb());

const nativeFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (url.includes("/api/profile-photos") && (init?.method || "GET").toUpperCase() === "POST") {
    if (new URLSearchParams(window.location.search).get("failUpload") === "1") {
      return new Response(JSON.stringify({ error: "The photo could not be uploaded." }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }
    const db = readDb();
    db.photos.push({
      user_id: MEMBER_ID,
      id: `photo-${db.photos.length + 1}`,
      storage_path: "own/uploaded.webp",
      mime_type: "image/webp",
      file_size_bytes: 2048,
      moderation_status: "pending",
      created_at: "2026-12-17T00:00:00.000Z",
    });
    writeDb(db);
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  }
  return nativeFetch(input, init);
};
