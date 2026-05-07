module.exports = {
  apps: [
    {
      name: "discord-persona",
      cwd: "/home/marcos/discord-persona",
      script: "src/app.js",
      interpreter: "node",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_memory_restart: "400M",
      time: true,
      env: {
        NODE_ENV: "production"
      }
    }
  ]
};
