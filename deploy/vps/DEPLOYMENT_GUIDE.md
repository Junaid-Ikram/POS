# BillMate Licensing Authority — Ubuntu VPS Deployment Guide

Tailored deployment guide for **Junaid Ikram** on Ubuntu VPS **`161.97.163.157`**.

> **Security Note:** Never commit your VPS `root` password, RDP password, or `.env` secrets to GitHub. Where a password is required below, enter it interactively when prompted.

---

## Option 1: Fast Deployment from Windows PowerShell (SSH — Recommended)

### Step 1 — Upload the Standalone `275 KB` Authority Bundle from Your Windows PC
Open **PowerShell** on your Windows computer and run:

```powershell
scp "c:\Users\junai\Desktop\clone\deploy\billmate-authority-vps.tar.gz" root@161.97.163.157:/tmp/
```
- If prompted `Are you sure you want to continue connecting (yes/no)?`, type `yes` and press Enter.
- Enter your VPS `root` password when prompted.

> To regenerate `billmate-authority-vps.tar.gz` after any future code changes:
> ```powershell
> powershell -ExecutionPolicy Bypass -File "c:\Users\junai\Desktop\clone\deploy\build-vps-bundle.ps1"
> ```

---

### Step 2 — Connect to Your Ubuntu VPS via SSH
```powershell
ssh root@161.97.163.157
```
*(Alternatively, you can connect via **Windows Remote Desktop Connection (`mstsc`)** to `161.97.163.157` with username `user`, open a Terminal inside Ubuntu, and run `sudo -i` before running the commands below.)*

---

### Step 3 — Configure Firewall, Install Node.js 24 LTS & Extract Bundle
Run the following commands on your Ubuntu VPS (`root@161.97.163.157`):

```bash
# 1. Update packages & configure UFW firewall
# Note: Keeps port 4000 internal-only; allows SSH (22), RDP (3389), HTTP (80), HTTPS (443)
apt update && apt upgrade -y
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 3389/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

# 2. Install Node.js 24 LTS (required for built-in node:sqlite & --experimental-strip-types)
curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
apt install -y nodejs
node -v   # Should print v24.x.x

# 3. Create dedicated non-root service user & extract the BillMate Authority bundle
useradd --system --create-home --home-dir /home/billmate --shell /usr/sbin/nologin billmate || true
mkdir -p /opt/billmate
tar -xzf /tmp/billmate-authority-vps.tar.gz -C /opt/billmate
rm -f /tmp/billmate-authority-vps.tar.gz

# 4. Install the single runtime dependency (zod)
cd /opt/billmate
npm install --omit=dev
```

> **If deploying directly from GitHub instead of `scp`:**
> ```bash
> apt install -y git
> git clone https://github.com/Junaid-Ikram/POS.git /opt/billmate
> cd /opt/billmate && npm install --omit=dev
> cd /opt/billmate/apps/license-authority/admin-app && npm install && npm run build
> ```

---

### Step 4 — Create Production `.env` Secrets & Super Admin Credentials
```bash
cp /opt/billmate/deploy/vps/.env.production.example /opt/billmate/.env
sed -i "s/REPLACE_WITH_64_HEX_CHARS_FROM_OPENSSL_RAND/$(openssl rand -hex 32)/" /opt/billmate/.env
nano /opt/billmate/.env
```

Edit these lines inside `nano`:
```env
NODE_ENV=production
BILLMATE_VPS_MODE=true
BILLMATE_BIND_HOST=127.0.0.1
PORT=4000
BILLMATE_DISABLE_UDP_DISCOVERY=true

# Auto-generated 64-hex session secret (already filled by sed above)
BILLMATE_SESSION_SECRET=<keep-generated-hex>

# Your Super Admin login credentials for the Control Center
BILLMATE_ADMIN_USERNAME=junaid
BILLMATE_ADMIN_PASSWORD=<ChooseAStrong16CharPassword!>

# Set true to access Web Admin Portal at /portal/ (password-protected)
# Set false if you ONLY want to connect from your Windows Admin Desktop App
BILLMATE_SERVE_ADMIN_PORTAL=true
BILLMATE_ADMIN_PORTAL_PATH=/portal

# Allowed browser origins (replace with your domain once connected, or keep IP for initial testing)
BILLMATE_ADMIN_ALLOWED_ORIGINS=http://161.97.163.157,https://license.yourdomain.com
```
Press `Ctrl + O`, `Enter` to save, then `Ctrl + X` to exit `nano`.

---

### Step 5 — Lock Permissions & Start the 24/7 `systemd` Service
```bash
chown -R billmate:billmate /opt/billmate /home/billmate
chmod 600 /opt/billmate/.env

cp /opt/billmate/deploy/vps/billmate-authority.service /etc/systemd/system/billmate-authority.service
systemctl daemon-reload
systemctl enable --now billmate-authority
systemctl status billmate-authority
```

Verify the server is responding locally:
```bash
curl http://127.0.0.1:4000/health
# Expected output:
# {"success":true,"service":"Billmate Licensing Endpoint","status":"operational"}
```

---

### Step 6 — Expose via Reverse Proxy (Caddy)

#### Option 6A — Using a Domain with Automatic Free HTTPS SSL (Recommended for Production)
1. Point an **A Record** in your DNS provider: `license.yourdomain.com` -> `161.97.163.157`.
2. Install Caddy and enable HTTPS:
```bash
apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
apt update && apt install -y caddy

cp /opt/billmate/deploy/vps/Caddyfile /etc/caddy/Caddyfile
sed -i "s/license.yourdomain.com/YOUR_ACTUAL_DOMAIN.com/g" /etc/caddy/Caddyfile
systemctl reload caddy
```
- **POS Authority URL:** `https://YOUR_ACTUAL_DOMAIN.com`
- **Admin Portal URL:** `https://YOUR_ACTUAL_DOMAIN.com/portal/`

#### Option 6B — Quick Test Using Raw IP (`http://161.97.163.157`) Before Buying a Domain
If you want to test immediately using `161.97.163.157` over HTTP port 80:
```bash
cat <<'EOF' > /etc/caddy/Caddyfile
:80 {
    encode zstd gzip
    reverse_proxy 127.0.0.1:4000 {
        header_up X-Forwarded-Proto {scheme}
        header_up X-Forwarded-For {remote_host}
    }
}
EOF
systemctl reload caddy
```
- **POS Authority URL:** `http://161.97.163.157`
- **Admin Portal URL:** `http://161.97.163.157/portal/`

---

## Step 7 — Verify Everything Works

1. Open `http://161.97.163.157/` (or `https://YOUR_ACTUAL_DOMAIN.com/`) in Chrome:
   - You should see ONLY `{"success":true,"service":"Billmate Licensing Endpoint","status":"operational"}` — zero tenant or license data exposed.
2. Open `http://161.97.163.157/portal/` (or `https://YOUR_ACTUAL_DOMAIN.com/portal/`):
   - You will see the **Billmate Licensing Authority Sign-In** screen.
   - Sign in with `BILLMATE_ADMIN_USERNAME` and `BILLMATE_ADMIN_PASSWORD` from Step 4.
3. On any customer **Billmate POS** terminal:
   - On the Activation Screen, set **License Authority Server URL** to `https://YOUR_ACTUAL_DOMAIN.com` (or `http://161.97.163.157`) and click **Apply**.
   - Enter the customer's `BMT-...` activation key.

---

## How to Redeploy Code & Portal Updates to `161.97.163.157:4000` (Zero Data Loss & Zero Port 80/443 Conflict)

Because another web application already runs on ports `80`/`443` of `161.97.163.157`, **BillMate Licensing Authority runs exclusively on port `4000`** (`http://161.97.163.157:4000` and `http://161.97.163.157:4000/portal/`). Never enable Caddy on port `80`/`443` unless using a shared reverse-proxy virtual host.

Whenever new features or UI changes are made to the Licensing Authority Server or Admin Portal:

### Method A — One-Command Redeploy from Windows PowerShell (Recommended)
Open **PowerShell** on your Windows PC and run:

```powershell
powershell -ExecutionPolicy Bypass -File "c:\Users\junai\Desktop\clone\deploy\redeploy-vps.ps1"
```

What this script does automatically:
1. Rebuilds the **Admin Portal UI** (`apps/license-authority/admin-app/dist`).
2. Repackages `deploy/billmate-authority-vps.tar.gz`.
3. Uploads the bundle via `scp` to `root@161.97.163.157:/tmp/`.
4. Creates a timestamped safety backup (`/root/billmate-pre-redeploy-*.tar.gz`) of your live `/home/billmate/.billmate-authority` database + `/opt/billmate/.env`, extracts the updated code into `/opt/billmate` **without touching `.env` or your live licenses/keys**, restarts `billmate-authority`, and verifies `http://127.0.0.1:4000/health`.

---

### Method B — Exact Manual Step-by-Step Redeploy Commands

If you prefer running each step manually:

**1. On your Windows PC (PowerShell) — Rebuild UI & Bundle, then Upload:**
```powershell
cd "c:\Users\junai\Desktop\clone\apps\license-authority\admin-app"
npm.cmd run build

powershell -ExecutionPolicy Bypass -File "c:\Users\junai\Desktop\clone\deploy\build-vps-bundle.ps1"

scp "c:\Users\junai\Desktop\clone\deploy\billmate-authority-vps.tar.gz" root@161.97.163.157:/tmp/
```

**2. On your Ubuntu VPS (`ssh root@161.97.163.157`) — Backup, Extract & Restart:**
```bash
# 1. Safety backup of live licenses, Ed25519 keys, diagnostics & .env
tar -czf /root/billmate-pre-redeploy-$(date +%F_%H%M%S).tar.gz /home/billmate/.billmate-authority /opt/billmate/.env

# 2. Replace old portal dist & extract new Authority code (does NOT overwrite /opt/billmate/.env or /home/billmate/.billmate-authority)
rm -rf /opt/billmate/apps/license-authority/admin-app/dist
tar -xzf /tmp/billmate-authority-vps.tar.gz -C /opt/billmate
rm -f /tmp/billmate-authority-vps.tar.gz

# 3. Ensure port 4000 direct mode is active in .env (zero conflict with your other app on port 80/443)
sed -i 's/^BILLMATE_BIND_HOST=.*/BILLMATE_BIND_HOST=0.0.0.0/' /opt/billmate/.env
sed -i 's|^BILLMATE_ADMIN_ALLOWED_ORIGINS=.*|BILLMATE_ADMIN_ALLOWED_ORIGINS=http://161.97.163.157:4000|' /opt/billmate/.env

# 4. Fix file ownership & restart systemd service
chown -R billmate:billmate /opt/billmate /home/billmate
chmod 600 /opt/billmate/.env
systemctl restart billmate-authority

# 5. Verify live health on port 4000
curl -i http://161.97.163.157:4000/health
```

- **POS License & Sync Server URL:** `http://161.97.163.157:4000`
- **Super Admin Control Center URL:** `http://161.97.163.157:4000/portal/` (Hard-refresh browser with `Ctrl + Shift + R` after redeploying so Chrome loads the new UI bundle.)

---

## Useful Maintenance Commands on Ubuntu VPS

```bash
# View live Authority server logs
journalctl -u billmate-authority -f

# Restart Authority server after editing .env
systemctl restart billmate-authority

# Backup Authority databases (licenses, Ed25519 keys, admin users, diagnostics)
tar -czf /root/billmate-authority-backup-$(date +%F).tar.gz /home/billmate/.billmate-authority /opt/billmate/.env
```
