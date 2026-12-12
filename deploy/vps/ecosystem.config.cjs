module.exports = {
  apps: [
    {
      name: 'billmate-license-authority',
      cwd: '/opt/billmate/apps/license-authority/server',
      script: 'node',
      args: '--experimental-strip-types --env-file=/opt/billmate/.env src/server.ts',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
        BILLMATE_VPS_MODE: 'true',
        BILLMATE_BIND_HOST: '127.0.0.1',
        PORT: '4000'
      }
    }
  ]
};
