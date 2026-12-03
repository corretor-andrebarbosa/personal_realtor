// pm2 start ecosystem.config.cjs
// Um único monitor no número 8008 (5583996828008): grupos de corretores e mensagens diretas.
// Usa a sessão já pareada com o 8008 (.baileys_auth_dms). Se pedir QR, escaneie com o celular do 8008.
// Grupos monitorados: variável WA_GROUPS no .env (vazio = todos os grupos do 8008).
module.exports = {
  apps: [
    {
      name: 'wa-8008',
      script: 'index.mjs',
      cwd: __dirname,
      env: {
        WA_AUTH_DIR: '.baileys_auth_dms',
        WA_MODE: 'all',
        WA_PHONE: '5583996828008',
        PORT: '3001',
      },
    },
  ],
};
