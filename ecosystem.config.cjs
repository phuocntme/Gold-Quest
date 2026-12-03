module.exports = {
  apps: [
    {
      name: 'gold-quest',
      script: 'server.js',
      instances: 1,
      exec_mode: 'fork',
      env: {
        NODE_ENV: 'production',
        PORT: 5002,
        PUBLIC_URL: 'https://n02-game.flows.ovh'
      }
    }
  ]
};
