// Supabase Edge Function entry point. All the logic is in handler.ts (tested in handler.test.ts).
// Deploy with verify_jwt off: pg_cron calls it without a user, and it can only mail due warnings to the owner.
import { handle } from './handler.ts';

Deno.serve((req) => handle(req, { env: Deno.env.toObject(), fetch }));
