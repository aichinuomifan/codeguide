import { z } from "zod";

export const DatabaseSchema = z.object({
  url: z.string().url(),
  poolSize: z.number().int().min(1).max(50).default(10),
});

export const AppConfigSchema = z.object({
  port: z.number().int().min(1).max(65535).default(3000),
  host: z.string().min(1).default("0.0.0.0"),
  database: DatabaseSchema,
  features: z.record(z.string(), z.boolean()).default({}),
});

export type AppConfig = z.infer<typeof AppConfigSchema>;
