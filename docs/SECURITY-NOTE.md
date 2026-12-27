# EduCRM security note

**The promise:** student data opens only on registered PCs inside the office. Stored phone numbers stay masked for every role, and there is no export.

## How each rule is kept

| Rule | How EduCRM keeps it |
|---|---|
| Office network only | The server sits on the office network with no open port to the internet. It also checks each address and refuses anything outside the office range, including the sign-in page |
| Registered PCs only | A manager's one-time code registers a PC. Its browser makes a private key that can't be exported and signs every request. Copied cookies, replayed requests and edited requests all fail |
| Contacts stay masked | Numbers and emails are encrypted and never sent to a screen. The gateway dials and sends. Numbers typed into chats are hidden too |
| No bulk export | There is no export. Student lists show 25 rows, and the pipeline 10 a column. Opening more than 40 students in an hour signs a counsellor out and alerts the manager |
| Every view is logged | The log line is written before the data is sent. The database refuses edits, and a changed line is detected by a seal whose key is outside the database. Someone with the database file could still cut lines off the end |
| Copy, print, photos | Copying and printing are blocked and logged. Each screen carries the viewer's name, PC and time, so a photo points back to its source |

**If the server or a backup is stolen:** contacts and messages are encrypted with AES-256, with one key for each student. Backups are encrypted and never contain the main key. The main key sits on the server, and names, cities and programmes are not encrypted one by one, so the server needs full-disk encryption too.

**Messages from outside** arrive on a separate port that can only take things in. Each provider's signature is checked. With no secret set, it refuses everything.

## DPDP Act, in force from 13 May 2027

- **Consent and notice:** recorded with source, time and wording for every student.
- **Under 18:** students marked under 18 stay locked until a one-time link, sent to a separate parent's number, is completed. The parent's identity is self-declared today. The Rules ask for verified identity, so add DigiLocker or a similar check before launch.
- **Withdrawal:** "STOP" on any text channel ends outreach on all of them.
- **Erasure:** destroys that student's key in the live system. Older backups still hold it, so delete them on schedule and repeat the erasure after any restore.
- **Breach:** the Board and students must be told without delay, with details in 72 hours. The log shows who opened what. Sending the notices is manual.
- **One-year rule:** the Rules say to keep data and logs for at least a year, then erase them. Logs are kept, but timed retention is not built yet.

## What it can't stop

- A person can photograph a screen or write down what they hear. The watermark and view limit make that traceable and slow.
- Remote desktop into an office PC looks like someone sitting at it. EduCRM can't detect that, so block those tools on the PCs and the firewall.
- Whoever runs the server holds the main key, and an administrator on a registered PC could misuse it while signed in. Keep both jobs to few, named people.
- WhatsApp, SMS, email and phone companies carry the messages, so they see numbers. Sign data-processing terms with each.
- This has been tested by its author, not by an outside security firm. Get an independent test before real student data goes in.

**Proof:** 36 automated tests, and a drill on the Security page that sends nine attack attempts we wrote to the running server.
