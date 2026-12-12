import { spawn } from 'node:child_process';
import os from 'node:os';

function getLocalIpAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(interfaces)) {
    // Skip virtual host adapters like VirtualBox / vEthernet if real Wi-Fi/Ethernet exists
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.push({ name, address: iface.address });
      }
    }
  }
  // Sort so Wi-Fi and Ethernet appear first over VirtualBox/VM adapters
  addresses.sort((a, b) => {
    const isVirtualA = /virtual|vbox|vmware/i.test(a.name) || a.address.startsWith('192.168.56.');
    const isVirtualB = /virtual|vbox|vmware/i.test(b.name) || b.address.startsWith('192.168.56.');
    if (isVirtualA && !isVirtualB) return 1;
    if (!isVirtualA && isVirtualB) return -1;
    return 0;
  });
  return addresses;
}

const localIps = getLocalIpAddresses();
const primaryLanIp = localIps[0]?.address || '192.168.1.14';

console.log('\n========================================================================');
console.log('       BILLMATE LICENSE AUTHORITY SYSTEM (SERVER + ADMIN UI)');
console.log('========================================================================');
console.log('  -> Authority Server (Local):    http://localhost:4000');
console.log(`  -> Authority Server (LAN/Wi-Fi): http://${primaryLanIp}:4000`);
if (localIps.length > 1) {
  localIps.slice(1).forEach((item) => {
    console.log(`     * Alternative IP (${item.name}): http://${item.address}:4000`);
  });
}
console.log('  -> Admin Management Portal:     http://localhost:5173');
console.log('------------------------------------------------------------------------');
console.log(`  NOTE FOR MULTI-TERMINAL POS (SYSTEM 2):`);
console.log(`  On other computers, open Billmate POS and set the License Server to:`);
console.log(`  >> http://${primaryLanIp}:4000 <<`);
console.log('========================================================================\n');

// 1. Launch Authority Backend Server (Port 4000) with auto-reload on code changes
const server = spawn('node', ['--watch', '--experimental-strip-types', 'apps/license-authority/server/src/server.ts'], {
  stdio: 'inherit',
  shell: true
});

// 2. Launch Authority Admin Workstation Web App (Port 5173)
const adminApp = spawn('cmd', ['/c', 'npx', 'vite', 'apps/license-authority/admin-app/renderer', '--port', '5173', '--host'], {
  stdio: 'inherit'
});

const cleanup = () => {
  try { server.kill(); } catch {}
  try { adminApp.kill(); } catch {}
  process.exit(0);
};

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
process.on('exit', cleanup);
