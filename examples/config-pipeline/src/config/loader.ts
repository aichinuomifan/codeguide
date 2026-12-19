import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { AppConfigSchema, type AppConfig } from "./schema";

interface CliFlags {
  config?: string;
}

const defaults = {
  port: 3000,
  host: "0.0.0.0",
  database: {
    url: "postgres://localhost:5432/app",
    poolSize: 10,
  },
  features: {},
};

function parseFlags(argv: string[]): CliFlags {
  const configIndex = argv.indexOf("--config");
  return configIndex >= 0 && argv[configIndex + 1] ? { config: argv[configIndex + 1] } : {};
}

function findDefaultConfig(): string | undefined {
  return process.env.CONFIG_FILE;
}

function readEnvOverrides(env: NodeJS.ProcessEnv): Record<string, unknown> {
  const overrides: Record<string, unknown> = {};
  if (env.PORT) overrides.port = Number(env.PORT);
  if (env.HOST) overrides.host = env.HOST;
  if (env.DATABASE_URL) {
    overrides.database = {
      url: env.DATABASE_URL,
      ...(env.DATABASE_POOL_SIZE ? { poolSize: Number(env.DATABASE_POOL_SIZE) } : {}),
    };
  }
  return overrides;
}

function merge(...layers: unknown[]): Record<string, unknown> {
  const objects = layers.filter((layer): layer is Record<string, unknown> => typeof layer === "object" && layer !== null);
  return Object.assign({}, ...objects);
}

function resolvePaths(config: AppConfig, baseDir: string): AppConfig {
  return {
    ...config,
    database: {
      ...config.database,
      url: config.database.url.startsWith("file:") && !isAbsolute(config.database.url)
        ? `file:${resolve(baseDir, config.database.url.slice(5))}`
        : config.database.url,
    },
  };
}

export async function loadConfig(
  argv: string[],
): Promise<AppConfig> {
  const flags = parseFlags(argv);
  const filePath = flags.config ?? findDefaultConfig();

  // Start with an empty object so a missing file is harmless.
  let raw: unknown = {};

  if (filePath) {
    const source = await readFile(filePath, "utf8");
    raw = parseYaml(source);
  }

  const merged = merge(
    defaults,
    raw,
    readEnvOverrides(process.env),
  );

  const config = AppConfigSchema.parse(merged);
  return resolvePaths(config, dirname(filePath ?? "."));
}
