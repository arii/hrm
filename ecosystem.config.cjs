/* eslint-env node */
module.exports = {
  apps: [
    {
      name: 'hrm-server',
      script: './scripts/start-production.sh',
      interpreter: 'bash',
      time: true,
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      // Prefer IPv4 first: Spotify API timeouts observed in production come
      // from IPv6 Happy Eyeballs (Timeout.internalConnectMultipleTimeout).
      // interpreter is bash (start-production.sh), so node_args would not
      // reach Node: pass the flag through NODE_OPTIONS so child Node gets it.
      // Pass PORT from the environment, otherwise it will be undefined
      // and the application can decide on a default.
      env: {
        NODE_ENV: 'production',
        NODE_OPTIONS: '--dns-result-order=ipv4first',
        LOG_LEVEL: process.env.LOG_LEVEL || 'warn',
        PORT: process.env.PORT,
        SPOTIFY_CLIENT_ID: 'test_client_id',
        SPOTIFY_CLIENT_SECRET: 'test_client_secret',
      },
      env_production: {
        NODE_ENV: 'production',
        NODE_OPTIONS: '--dns-result-order=ipv4first',
        LOG_LEVEL: process.env.LOG_LEVEL || 'warn',
        PORT: process.env.PORT,
        SPOTIFY_CLIENT_ID: 'test_client_id',
        SPOTIFY_CLIENT_SECRET: 'test_client_secret',
      },
    },
  ],
}
