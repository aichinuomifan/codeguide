import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/loader";

function fixture(name: string): string {
  return new URL(`./fixtures/${name}`, import.meta.url).pathname;
}

describe("loadConfig", () => {
  it("lets environment variables override file values", async () => {
    process.env.PORT = "8080";
    const config = await loadConfig(["--config", fixture("port.yml")]);
    expect(config.port).toBe(8080);
  });

  it("falls back to the schema default", async () => {
    delete process.env.PORT;
    const config = await loadConfig(["--config", fixture("minimal.yml")]);
    expect(config.port).toBe(3000);
  });
});
