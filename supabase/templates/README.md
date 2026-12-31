# Sign-in email templates

Supabase sends these two emails through custom SMTP (Resend), from `no-reply@earthlog.online`. They are not applied
automatically: paste them into the dashboard after any change here. The current versions (10-minute expiry) were pasted on 31 December
2026. Paste a single-line copy (strip the indentation): the dashboard's editor re-indents every new line.

| Supabase template | When it is sent | Subject | Body |
|---|---|---|---|
| **Confirm sign up** | the first time an email address signs in | `Welcome to Earth Online – your code is {{ .Token }}` | [`confirm-signup.html`](confirm-signup.html) |
| **Magic link or OTP** | every later sign-in | `{{ .Token }} is your Earth Online sign-in code` | [`magic-link.html`](magic-link.html) |

## How to apply

1. Supabase → **Authentication → Emails → Templates**. For each row above: open the template, paste the subject,
   replace the whole message body with the file's contents, and **Save**.
2. Supabase → **Authentication → Emails → SMTP Settings**: sender email `no-reply@earthlog.online`, sender name
   `Earth Online`.
3. Supabase → **Authentication → Sign In / Providers → Email**: keep **Email OTP Expiration** at `600` seconds. The
   emails say the button and code expire in 10 minutes. **Email OTP length** is 8; the game's code box takes 6 to 10 digits.
4. Resend → **Domains → earthlog.online**: turn **open tracking** and **click tracking** off. Click tracking rewrites
   links and breaks the sign-in button; the Privacy Policy also says emails are not tracked.
5. Sign in on the site with your own address and check that both the button and the code work.

## Why they look like this

- **Button and code.** Some mail filters (for example Microsoft's Safe Links) open links before the player does,
  which uses up the one-time link. The one-time code (8 digits, set by **Email OTP length**) still works, and it also helps when the link opens in a
  different browser from the game.
- **Code in the subject.** Phones show the subject in the notification and offer to copy the code, and every email
  gets a different subject, so mail apps don't fold them into one thread.
- **Short and plain.** One action, no images, no tracking and no player data (not even the email address), as
  Supabase recommends for sign-in emails. A line for people who didn't ask, and a real contact address in the
  footer because `no-reply@` is not read.
- Styles are inline and the layout uses tables, so Gmail, Outlook and Apple Mail show them the same way.
