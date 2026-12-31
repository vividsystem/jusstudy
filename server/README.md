# Server

## Staff permissions and fulfilment passkeys

Apply the staff migration before starting the updated server. It copies existing
admins into the Supa Admin permission and existing reviewers and fraud staff into
T1 review. Every staff request checks active permissions and a current Hack Club
NDA. The migration preserves existing shop orders and derives their budgets from
the checkout prices.

Fulfilment uses the hostname and origin of `CORS_ORIGIN` for WebAuthn. Use HTTPS in
production. A Supa Admin can issue a one-time passkey enrolment code from another
staff member's account in People lookup. Enrolment codes expire after 20 minutes.

To enrol the first Supa Admin, a database operator can issue a code from the
`server` directory against the intended database:

```sh
bun run scripts/issue-fulfilment-code.ts <user-id>
```

Share the code privately with the intended staff member. Use `--reset` after
verifying the user's identity if an existing passkey must be replaced.
