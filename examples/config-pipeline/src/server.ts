import type { AppConfig } from "./config/schema";
import { createHttpServer } from "./http/server";
import { connectDatabase } from "./database";

export async function startServer(config: AppConfig): Promise<void> {
  const server = createHttpServer({
    host: config.host,
    port: config.port,
  });

  const pool = await connectDatabase(
    config.database.url,
    config.database.poolSize,
  );

  await server.listen();
  console.log(`Listening on http://${config.host}:${config.port}`);

  server.on("close", () => pool.end());
}
