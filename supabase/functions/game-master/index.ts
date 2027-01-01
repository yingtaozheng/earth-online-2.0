// Supabase Edge Function entry point. All the logic is in handler.ts (tested in handler.test.ts).
// Deploy with verify_jwt off: handler.ts checks the signed-in user itself through /auth/v1/user.
import { handle } from './handler.ts';

Deno.serve((req) => handle(req, { env: Deno.env.toObject(), fetch }));
