# Acceptance tests

Written before the code. Each number appears in the name of at least one automated test. A test checks that none is missing.

| # | The product is accepted when |
|---|---|
| AT-01 | Without a session, every API route except sign-in answers 401 and touches no data |
| AT-02 | The 11th access code attempt within a minute gets 429, even if the code is right |
| AT-03 | With no access code set, or a short one, nobody can sign in |
| AT-04 | For each of the 4 roles and every operation, only the allowed ones work, and every refusal is audited |
| AT-05 | A request with an unknown field, such as `role`, is refused |
| AT-06 | A decision without a token is refused and changes nothing |
| AT-07 | A case can't run without an approval, and no state can be skipped |
| AT-08 | A used token is refused, also when it is sent twice at the same moment |
| AT-09 | A token is refused after 5 minutes, for another proposal, another decision or another approver |
| AT-10 | Nobody can review or decide their own proposal, including an admin, and the database refuses it too |
| AT-11 | A proposal without a safe plan can be rejected but not approved |
| AT-12 | A decision is refused if the warnings changed after the review, or weren't all acknowledged |
| AT-13 | An approved fix runs once, also when it is started twice at the same moment |
| AT-14 | A second payment for the same shipment gets a warning |
| AT-15 | The database refuses to change or delete an audit event |
| AT-16 | Verification finds an edited event, and a deleted newest event |
| AT-17 | If a change can't be saved, there is no audit event for it, and the reverse |
| AT-18 | A request from another origin, or without the right CSRF token, is refused |
| AT-19 | Script in evidence is shown as text and doesn't run, and the security headers are set |
| AT-20 | The same facts with different text give the same suggestion from the rules agent |
| AT-21 | A model's invalid or excessive answer is refused, and the case stays as it was |
| AT-22 | No proposal can exceed the value of the case |
| AT-23 | A session stops working after signing out, after an hour, and when the access code changes |
| AT-24 | Reasons, evidence, tokens and codes are in neither the audit log nor the console |
| AT-25 | Records of another tenant are answered as not found |
| AT-26 | A model request that could pass the daily limit is not sent |
| AT-27 | The full workflow works in a browser, with the keyboard only |
| AT-28 | axe-core finds no serious or critical problem on any screen, light and dark |
| AT-29 | The bundled plans equal a new computation, and the copied files match their recorded hashes |
| AT-30 | The what-if panel sends no request that changes data |
| AT-31 | A reset returns every invented case to its start and keeps the audit log |
