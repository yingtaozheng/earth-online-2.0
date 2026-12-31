// The Terms of Use and Privacy Policy are static pages in public/legal/, so they open without the app and can be
// linked from anywhere. Relative, so they work under GitHub Pages' /<repo>/ path too.
export const LEGAL = {
  terms: './legal/terms.html',
  privacy: './legal/privacy.html',
} as const;

// Who to write to. Sign-in emails come from no-reply@earthlog.online (Supabase custom SMTP through Resend), which
// nobody reads; replies and requests go to support. admin@ is the owner's own account for third-party services.
export const EMAIL = {
  support: 'support@earthlog.online',
  contact: 'contact@earthlog.online',
} as const;
