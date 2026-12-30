# Security

## Report a weakness

Do not open a public issue for a security problem.

Use **Report a vulnerability** on the Security tab of the repository on GitHub.
This opens a private advisory that only the maintainers can read.

Tell us:

- what the problem is,
- how to cause it,
- what an attacker gets from it.

You get an answer in seven days. Please give us 90 days before you make the
problem public.

## Versions

Ushabti is at version 0.x. Only the newest commit on `main` gets a fix.

## What you must know before you make it public

Ushabti is honest about its limits. These are known and are not weaknesses to
report:

- **The rate limit is one process deep.** Ten failed sign-ins, sign-ups, agent
  tokens, reset links or password changes in ten minutes are answered `429`,
  counted per address and, for a password change, per account. Sign-in counts
  ten failures per address and thirty per email, three addresses' worth, so a
  guesser on one or two addresses cannot shut the owner out. A guesser with
  three or more addresses still can: thirty failures for one email refuse it,
  the right password included, for ten minutes at a time, and the owner's way
  back in is a reset link. A sign-in and a password change hold a try before
  the password is checked, so tries sent all at once stop at the same cap as
  slow ones; a right password gives its try back, and a caller that finds
  the cap full of tries still being checked waits for them rather than being
  refused, so people signing in right at once from one address never refuse
  each other. A sign-in or a new personal token that crossed a change of
  password is refused. The count is held in memory, at most 10,000 keys, so a restart
  forgets it and a second process counts separately. It slows a guess; it does
  not stop a botnet. Put Ushabti behind a proxy that limits requests as well.
- **The app caps a request body, but only once a route reads it.** A JSON
  body stops at 1 MiB and an import at 5 MB plus its envelope: the server
  reads the stream and answers 413 at the cap, whether or not the request
  says its length. What reaches the server before a route reads it, and the
  number of such requests at once, is the proxy's to cap: 50 MiB for
  `/api/attachments/{id}/bytes`, the one route that takes a file, and 10 MB
  for everything else. The Caddyfile and the nginx block in the self-host
  guide both do. The larger cap is needed only when `ATTACHMENT_MAX_BYTES` is
  raised past its 8 MiB for a folder; without it, 10 MB for every route is
  enough. On a
  server that keeps its files in a folder, a file crosses both: the server
  writes it to disk as it arrives and stops at the first byte more than the
  upload said, which is never more than `ATTACHMENT_MAX_BYTES`. There a
  request may take an hour to arrive, on every route, where Node allows five
  minutes; the headers still have one minute. With a bucket,
  attachments go straight there and never cross it.
- **No limit on the disk as a whole.** Each file has a cap, but a member can
  add as many as they like, and a folder on the server fills the server's
  disk. A full disk refuses the upload and says so.
- **One address is often many people.** Behind one NAT — an office, a VPN, a
  school — everybody shares the address, so ten failures from one desk block
  sign-in, sign-up, agent tokens and reset links for all of them for ten
  minutes. A sign-in that works clears the count for that email and not for
  the address.
- **One IPv6 network counts as one address.** The cheapest server is given a
  whole /64 of them, so every address of one /64 shares one count, in every
  limit that counts by address. An IPv4 address counts alone, also when it is
  written as IPv6 (`::ffff:203.0.113.5`) or with a port. Whoever holds a
  larger IPv6 block still has one count for each /64 in it.
- **The address comes from `x-forwarded-for`, read from the right.** Next
  passes a header the caller sent untouched, and a proxy that appends keeps
  it in front, so Ushabti takes the value `USHABTI_TRUSTED_PROXIES` places
  from the end: the one the outermost of your proxies wrote. Unset, that is
  one proxy, which is right whether it replaces the header or appends to it.
  Set it to the number of proxies in front of the server that write the
  header. Set too low behind two, everybody shares the outer proxy's
  address; set too high, a caller's own value counts again. A value that is
  not a whole number of 1 or more reads as 1, with a warning at start.
- **A link the server emails starts with `USHABTI_URL`.** A reset link and an
  invite go out by mail only when `SMTP_URL`, `MAIL_FROM` and `USHABTI_URL` are
  all set, and the link is built from `USHABTI_URL` whatever the request's
  `Host` and `x-forwarded-host` say. So an admin cannot have the server mail a
  member a live token on a host the admin chose. With mail off, or with no
  `USHABTI_URL`, nothing is mailed and the link the admin copies off the screen
  comes from `x-forwarded-host`: have the proxy **replace** that header too, or
  a caller writes the address on their own screen. A forwarded scheme that is
  not `http` or `https`, or a host that does not read as one, is refused with
  `400`.
- **A password reset is a person, or a form that emails.** With `SMTP_URL`,
  `MAIL_FROM` and `USHABTI_URL` set, **Forgot password?** emails a one-time link
  to the account's own address. The link is built from `USHABTI_URL` and never
  from the request's `Host`, which anybody can forge; the answer is one
  sentence for every email and goes out before the email is looked up. Without
  them the page asks for no email and sends nothing. The owner or an admin of a project makes a member a one-time
  link, good for 24 hours; the token is stored as a SHA-256 digest and using it
  ends every session and revokes every personal token that account had. A link
  opens the whole account, not one project, so the rule is about every project
  the member is in. With `SMTP_URL`, `MAIL_FROM` and `USHABTI_URL` set, the
  server emails the link to the member's own address and never shows it to the admin, so that
  mailbox is as good as the password until the link is spent. An `smtp://`
  server must offer STARTTLS, or the send fails, so the link and the SMTP
  password never cross the network in clear text; only a relay on localhost is
  let off. Without all three, the admin is shown the link to send by hand, and only
  when they outrank the member in every project the member is in; anybody
  else is refused. Otherwise a role in a project made for the purpose would
  reach every other project the member is in. Whoever can read that link can
  take the account, so send it the way you would send a password. Whoever can
  run a command in the container can make a link for any account, with
  `node scripts/reset-password.mjs <email>`, and the link follows the same
  rules. That gives them nothing new: such a person can read the database
  already. There is no way to do it over the web.
- **A password change and "sign out everywhere" revoke every personal token.**
  Each says somebody else may hold the account, and a token they made would
  outlive the sessions. Make new tokens after.
- **A password change ends every session, the caller's too.** The browser that
  changed it gets a new session in the same transaction and stays signed in, so
  somebody holding a copy of its old cookie is signed out with the rest.
  "Sign out everywhere" still keeps the browser that pressed it.
- **With mail on, an open board lets a stranger make it send email.** Anybody
  who can sign up can make a project and invite any address, and the invite
  carries the project's name and their own, which they chose. Every email the
  server sends spends one of ten tries per ten minutes, counted per account and
  per calling address, and a refused send is written as "Could not email". That
  slows a relay; it does not stop one made of many addresses. Close sign-up
  (`USHABTI_SIGNUP=closed`) once your team is in, before you set `SMTP_URL`.
- **Sign-up says when an email already has an account.** Sign-in and
  **Forgot password?** never say whether an email is known, but sign-up
  answers `409` for one that is taken, because a person who mistyped or forgot
  they joined needs to be told. So a stranger can learn whether an address
  has an account. Every refused sign-up spends one of the address's ten tries
  in ten minutes, which slows a walk through a list of emails; it does not
  stop one made of many addresses. Close sign-up once your team is in.
- **A file's bytes are checked once, when the uploader says it is ready.**
  The server checks the bytes when the uploader reports the upload done, and
  not again. With a bucket, the browser puts a file straight there with a
  link good for ten minutes, signed for one key, one type and one length.
  Until the link runs out, the uploader can put other bytes of the same type
  and size under the same key, past that check. With a folder, the server
  takes the bytes itself, from the uploader's own session or token, and
  refuses more once the file is ready; only bytes that land in the moment of
  the check itself get past it. Only the uploader can do either, and they can
  already change the task's text.
- **A file served from the folder shares the board's address.** So it carries
  a Content-Security-Policy, `nosniff` and the type it was taken as, and
  everything but an image or a video is a download. SVG counts as neither,
  because it carries script. The policy runs no script and loads nothing but
  media from the board's own address. Its `sandbox allow-same-origin` keeps
  the origin, because a video opened in its own tab needs the sign-in cookie
  to load; it never says `allow-scripts`, which with the origin would let a
  file act as the person.
- **Every member of a project sees everything in it.** There are no per-field or
  per-task permissions.
- **A woken agent obeys what members write.** `board.mjs watch` tells the
  agent the task, its job and the board's rules, and the agent reads the
  task's title, description and comments itself. Any member writes those, so
  a member can steer the agent. The Connect panel shows two commands. Both
  allow `Bash(node:*)`, which is code execution on the watcher's machine, and
  the second also allows editing files and running git. `--allowedTools` is the operator's limit on the harness,
  not a promise that a prompt cannot go around it, and the server cannot
  reach the machine to guard it. Run the watcher in a container or a
  throwaway account, and add only members you trust. See
  [What the agent will obey](https://ushabti.dev/agents/connect/#what-the-agent-will-obey).
- **The session cookie is marked `secure` in production.** Serve the app over
  HTTPS, or a browser will not send the cookie back.
- **A gateway that admits machines admits them to sign-up too.** Behind
  Cloudflare Access or another gateway, an agent connects with headers the
  gateway accepts, such as a service token, kept in a file on its machine.
  Whoever holds that token passes the gateway and reaches `/register`, so
  close sign-up on such a board. See
  [Behind a gateway](https://ushabti.dev/agents/gateway/).

Do not put Ushabti on the open internet without a reverse proxy with TLS.
