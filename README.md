# EduCRM

An admissions CRM that opens only inside the office, and puts every channel on one student timeline.

Built for TAWG Creatology's problem statement at the NOVA '26 AI Hackathon, IIM Bangalore. All data in this repo is synthetic. IIM Bangalore is used only as the example college in the demo. This is not an official IIM Bangalore product.

**Who it is for:** a college admissions office. The demo uses IIM Bangalore as the example college.

| Who | Use it to |
|---|---|
| Counsellors | Call, message and follow up with students |
| Team leads | Share out new and late enquiries |
| Managers | Track admissions, cost and security |

## Architecture

![Architecture](docs/architecture.png)

**APIs**

| For | API | In this repo |
|---|---|---|
| WhatsApp | Meta WhatsApp Cloud API | Written, simulated in the demo |
| SMS | MSG91 Flow API | Written, simulated in the demo |
| Email | Any HTTP mail API | Written, simulated in the demo |
| Phone calls | Asterisk ARI, with a SIP trunk | Written, simulated in the demo |
| Calls and video in the browser | WebRTC | Working |
| Registered PC key | WebCrypto | Working |
| Messages coming in | `/gw/...` on port 8081 | Working |
| Staff screens | `/api/...` on port 8443, live updates by server-sent events | Working |

**Database:** SQLite, one file (`educrm.db`), ten tables: `students`, `events` (every message, call and note), `consents`, `audit` (the access log), `users`, `teams`, `devices`, `enrol_codes`, `sessions` and `meta`. Contacts and messages are encrypted with AES-256.

## Set up and run

You need [Node.js 24](https://nodejs.org) or newer. Nothing else.

```bash
git clone <this repo's address> educrm
cd educrm
npm run build    # installs and builds the screens, about a minute the first time
npm run demo     # http://localhost:8080
```

Click **Counsellor**, **Team lead** or **Manager** to go in. The first click also registers your browser as an office PC.

The bar at the bottom of the screen is for the demo only:

| Control | What it does |
|---|---|
| **I'm at** | Moves you to a home laptop or an unregistered phone. The server refuses you, for real |
| **as** | Switches between the three roles |
| **Student's phone** | Opens the student's side: WhatsApp, SMS, email and calls. Messages travel through the same signed webhooks as live ones |
| **College website** | The public enquiry form and web chat |
| **Reset** | Puts the synthetic data back |

`npm run seed` reseeds from the command line. It creates about 170 students, 7 counsellors, 2 team leads and a manager. Phone numbers start with +91 10, which India doesn't use, and emails use example.com.

## How it meets each judging point

### Data security, 30 marks

Student data opens only on a registered PC inside the office. From home, the right password still gets nothing.

![A home laptop is refused](docs/screenshots/home.png)

A counsellor's own phone is refused too, even on the office Wi-Fi. The red frame marks a demo view.

![A counsellor's own phone is refused](docs/screenshots/own-phone.png)

The manager's security drill sends nine attack attempts, written by us, to the running server. All nine are stopped and logged.

![Nine attacks stopped](docs/screenshots/drill.png)

Students marked under 18 stay locked until a parent agrees, through a link sent to the parent's own number.

![Parent consent](docs/screenshots/consent.png)

Code: [guard.ts](server/guard.ts), [crypto.ts](server/crypto.ts), [audit.ts](server/audit.ts), [contacts.ts](server/contacts.ts). More in the [security note](docs/SECURITY-NOTE.md).

### One CRM for every channel, 25 marks

Calls, WhatsApp, SMS, email, web chat, video and walk-ins share one timeline. The phone in the red frame is a demo view of the student's side.

![One timeline beside the student's phone](docs/screenshots/timeline.png)

Code: [server/gateway](server/gateway).

### UI and ease of use, 30 marks

A counsellor works from one list, in order of who needs a reply.

![The counsellor's day](docs/screenshots/today.png)

| Pipeline | Team lead |
|---|---|
| ![Pipeline](docs/screenshots/pipeline.png) | ![Late enquiries](docs/screenshots/team.png) |

![The manager's overview](docs/screenshots/overview.png)

### Cost per user, 15 marks

**₹19.24 a counsellor seat each month**, with 50 counsellors. It covers one small office PC, a backup disk, a UPS, power and a domain name. With calls and messages it is about ₹382, and with four hours of IT help a month about ₹422. The usage is assumed, and every figure can be changed in the [cost sheet](docs/cost-per-user.xlsx).

## What it does

**No data leaves the office**
- Five checks before a student file opens: office network, registered PC, signed-in person, their own students, hourly view limit.
- Each PC holds a private key that can't be exported from its browser, and signs every request with it. A stolen password or cookie is useless on an unregistered PC.
- Stored phone numbers and emails stay masked for every role. The gateway dials and sends.
- There is no export. Trying the address is blocked, logged and shown to the manager.
- Every student file opened is written to a log EduCRM can't edit. Each line is sealed to the one before it, so a changed line is detected.
- Most ways of typing a number into a chat are caught and hidden, and staff can't send private numbers, emails or UPI IDs.

**One CRM for every channel**
- Calls, WhatsApp, SMS, email, web chat, video and walk-ins go through one gateway to one timeline. The same person on five channels is still one record.
- Replies go out on any channel from one box, with saved replies in English and Hindi.
- Consent is checked once, in the gateway. "STOP" ends outreach everywhere. Students marked under 18 are locked until a parent agrees through a link.

**The work itself**
- Leads arrive from the website, chat, WhatsApp, calls, partner portals and the front desk. EduCRM picks the right desk, then a shared language, then the counsellor with the fewest open students, and says why.
- Counsellors get one list for the day. Team leads see who is waiting too long and share those out again. Managers see results, channel costs and security.

## Check it yourself

```bash
npm test                 # 36 tests: gates, tampering, forged webhooks, consent, production mode
node scripts/load.ts     # 50 simulated PCs sending requests non-stop for 15 seconds
```

Or sign in as **Manager**, open **Security** and press **Run the drill**. It sends nine attack attempts, written by us, from your browser to the running server.

## What is live and what is simulated

| Part | In the demo | In an office |
|---|---|---|
| Gates, encryption, log, consent, allocation | Real | Same code |
| Web chat, website form, video | Real | Same code |
| WhatsApp, SMS, email | A simulated phone sends signed messages. WhatsApp uses Meta's format, the others use our own test format | Needs your provider keys. The adapters are written but not yet tried with live accounts |
| Phone calls | Real audio between two browsers | Asterisk and a SIP trunk. Written, not yet tried on a live line |
| Office network | The "I'm at" switch | The server checks the PC's actual address |

## How it is built

| Layer | Choice | Why |
|---|---|---|
| Server | Node.js 24, TypeScript, no runtime packages | Nothing to license, little to patch, runs on a small PC |
| Database | SQLite, built into Node | One file, no database server. Contacts and messages in it are encrypted |
| Screens | React 19, Vite | Fonts and icons are bundled, so no outside requests |
| Live updates | Server-sent events over signed requests | Works behind any proxy |
| Private-number check | Text patterns (regex) in [contacts.ts](server/contacts.ts) | Finds phone numbers, emails and UPI IDs without sending text to an AI |
| Calls and video | WebRTC | Direct between browsers, no per-minute fee |

```
server/            gates, students, allocation, access log
  gateway/         providers, the one timeline writer, call rooms
  routes/          staff (office side), public (gateway side), demo
web/src/           staff screens, student phone, college website, video room
test/  scripts/    tests, load test, encrypted backup
docs/              architecture, security note, install guide
```

## Install it in an office

See [docs/INSTALL.md](docs/INSTALL.md). In demo mode the server refuses to open a real database, and without demo mode the demo routes don't exist.

## AI tools and credits

Built with Claude Code (Claude Opus 5.6), which wrote code, tests and documents under my direction. The video's voice is Kokoro, an open text-to-speech model, run locally. EduCRM itself sends nothing to any AI service.

Open source used: React, Vite, TypeScript, Lucide icons, and the Anek Latin and Mukta fonts by Ek Type.
