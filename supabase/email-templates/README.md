# KunThai Supabase Auth email templates

Branded versions of the emails Supabase Auth sends (sign-in link, signup
confirmation, password reset, email change). They show the KunThai logo at the
top, like the security emails the edge functions send.

They are not applied automatically. To use them:

1. Supabase dashboard → Authentication → Emails → SMTP Settings: turn on custom
   SMTP with Resend (host `smtp.resend.com`, port 465, user `resend`, password =
   a Resend API key), sender `KunThai <no-reply@mail.kunthai.app>`. Without
   this, Supabase sends from its own address as "Supabase Auth".
2. Authentication → Emails → Templates: paste each file into the matching
   template (Magic Link, Confirm signup, Reset Password, Change Email Address)
   and set the subject.

Suggested subjects: "Your KunThai sign-in link", "Confirm your email for
KunThai", "Reset your KunThai password", "Confirm your new email for KunThai".
