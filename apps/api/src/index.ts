import { createApp } from './app.js';

const { app, config, database } = createApp();

const server = app.listen(config.port, () => {
  console.log(`[virallens-api] Listening on http://localhost:${config.port}`);
});

function shutdown(): void {
  server.close(() => {
    database.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
