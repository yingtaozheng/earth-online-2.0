// Which Supabase project holds the players' saves (project "yingtaozheng's Project", eu-west-1).
// Leave both empty to build the app without cloud sync.
//
// Both values are public by design: they ship inside the app, and the row
// level security rules in supabase/schema.sql are what protects the data.
// Never put a secret key (sb_secret_… or service_role) here.

const PROJECT_URL = 'https://nixkfqyedfdgadoyionx.supabase.co';
const PUBLISHABLE_KEY = 'sb_publishable_FflTOw3VTc01kMg7gFWJDg_A87B6E28';

export const CLOUD = {
  url: import.meta.env.VITE_SUPABASE_URL || PROJECT_URL,
  key: import.meta.env.VITE_SUPABASE_KEY || PUBLISHABLE_KEY,
};

export const cloudEnabled = Boolean(CLOUD.url && CLOUD.key);

/**
 * Offer email sign-in as the last step of the first-run tutorial. Needs custom SMTP in Supabase (set up through
 * Resend): the built-in sender allows only a couple of emails an hour for the whole project (ROADMAP §8).
 */
export const SIGN_IN_IN_TUTORIAL = true;
