# Installing EduCRM in an office

About two hours for someone comfortable with Linux. You need a small PC (8 GB memory is plenty), a fixed address for it on the office network, and a domain name for the links students open.

## 1. The server

Install Ubuntu Server with full-disk encryption, then Node.js 24.

```bash
sudo mkdir -p /opt/educrm && sudo chown $USER /opt/educrm
git clone <this repo> /opt/educrm && cd /opt/educrm
npm run build
cp .env.example .env && chmod 600 .env
```

In `.env`, set `HOST` to the server's office address (for example `192.168.1.10`), and `OFFICE_CIDRS` to the office range (for example `192.168.1.0/24`). Never forward port 8443 on the router. If staff can reach the office over a VPN, leave the VPN range out.

Make a main key and store a copy in a safe. Without it, no backup can be opened.

```bash
openssl rand -base64 32    # paste as MASTER_KEY in .env
```

## 2. A certificate the office PCs trust

Browsers create device keys only on a secure address. [mkcert](https://github.com/FiloSottile/mkcert) makes a private certificate:

```bash
mkcert -install
mkcert -cert-file certs/server.crt -key-file certs/server.key educrm.office 192.168.1.10
```

Install mkcert's root certificate on each office PC, and point `educrm.office` at the server in the router's DNS.

## 3. First account and first PC

```bash
npm run setup    # creates the manager and prints a one-time code for the first PC
npm start
```

Open `https://educrm.office:8443` on that PC and enter the code. Run `npm run setup` again for each person. After that, the manager adds PCs from **Security > Add a PC**.

To start it with the PC, create `/etc/systemd/system/educrm.service`:

```ini
[Service]
WorkingDirectory=/opt/educrm
ExecStart=/usr/bin/npm start
User=YOUR_USER
Restart=always
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/opt/educrm/data
[Install]
WantedBy=multi-user.target
```

## 4. The door for messages

Run Cloudflare Tunnel on the server and point it at the gateway port only: `http://127.0.0.1:8081`. Never add port 8443 to the tunnel. Put the public address in `PUBLIC_URL`.

| Channel | Point the provider at | Set in `.env` |
|---|---|---|
| WhatsApp (Meta Cloud API) | `/gw/in/whatsapp` | `WHATSAPP_*` |
| SMS (MSG91, with a DLT template) | `/gw/in/sms` | `SMS_*`, `WEBHOOK_SECRET` |
| Email | `/gw/in/email` | `EMAIL_*`, `WEBHOOK_SECRET` |
| Partner portals, lead ads | `/gw/partner-lead` | `WEBHOOK_SECRET` |

SMS, email and partner messages must carry `x-educrm-signature`, the HMAC-SHA256 of the body in hex. If a provider can't sign, put a small relay in between. 

Meta accepts only approved templates once 24 hours have passed since a student last wrote. Register each saved reply in `server/templates.ts` with Meta as `educrm_hello`, `educrm_fees` and so on, in English (`en`) and Hindi (`hi`). Replace `{name}`, `{program}` and `{me}` with `{{1}}`, `{{2}}`, `{{3}}` in the order they appear.

## 5. Phone calls

Install Asterisk on the same server with your SIP trunk. Give each counsellor an extension, turn on ARI on loopback only, and set `ASTERISK_*`. Create a dialplan context named `educrm-outbound` that dials the trunk, and post call events to `/gw/in/voice`: `{"event":"ring","id":"…","from":"+91…"}` and `{"event":"answered" or "ended","room":"…"}`. Check with your telecom company which number series you must use for admission calls.

## 6. Backups

```bash
node --env-file=.env scripts/backup.ts /mnt/backup                      # run nightly from cron
node --env-file=.env scripts/backup.ts --restore educrm-DATE.enc out.db # try this once a month
```

Keep the backup disk in the office.

## Before real students

- Try each provider with a test number.
- Turn on disk encryption and screen locks on every registered PC.
- Block remote desktop tools (RDP, AnyDesk, TeamViewer, Chrome Remote Desktop) on those PCs and at the firewall. To EduCRM they look like someone sitting at the desk.
- Get an independent security test.
