import { loadConfig } from "./config/loader";
import { startServer } from "./server";

export async function main(argv: string[]): Promise<void> {
  try {
    const config = await loadConfig(argv);
    await startServer(config);
  } catch (error) {
    return handleConfigError(error);
  }
}

function handleConfigError(error: unknown): never {
  console.error("Failed to start:", error);
  process.exit(1);
}

if (require.main === module) {
  void main(process.argv.slice(2));
}
