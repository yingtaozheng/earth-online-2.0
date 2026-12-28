// Which Supabase project holds the players' saves. Leave both empty to build the app without cloud sync.
//
// Both values are public by design: they ship inside the app, and the row
// level security rules in supabase/schema.sql are what protects the data.
// Never put a secret key (sb_secret_… or service_role) here.

const PROJECT_URL = '';
const PUBLISHABLE_KEY = '';

export const CLOUD = {
  url: import.meta.env.VITE_SUPABASE_URL || PROJECT_URL,
  key: import.meta.env.VITE_SUPABASE_KEY || PUBLISHABLE_KEY,
};

export const cloudEnabled = Boolean(CLOUD.url && CLOUD.key);
