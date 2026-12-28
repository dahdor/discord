import { describe, expect, test } from "bun:test";
import { createShutdownController } from "../src/shutdown.ts";

describe("createShutdownController", () => {
  test("exits cleanly once destroy resolves and ignores duplicate triggers", async () => {
    const exits: number[] = [];
    const logs: string[] = [];
    let destroyCalls = 0;

    const controller = createShutdownController({
      destroy: async () => {
        destroyCalls += 1;
      },
      exit: (code) => exits.push(code),
      timeoutMs: 1_000,
      log: (msg) => logs.push(msg),
      logError: (msg) => logs.push(msg),
    });

    expect(controller.isShuttingDown()).toBe(false);
    controller.trigger("SIGTERM", 0);
    controller.trigger("SIGINT", 1);
    expect(controller.isShuttingDown()).toBe(true);

    await Bun.sleep(10);
    expect(destroyCalls).toBe(1);
    expect(exits).toEqual([0]);
    expect(logs).toEqual(["shutting down elkin (SIGTERM)..."]);
  });

  test("forces exit after timeout if destroy hangs (e.g. mid-login SIGTERM)", async () => {
    const exits: number[] = [];
    const errors: string[] = [];

    const controller = createShutdownController({
      destroy: () => new Promise<void>(() => {}),
      exit: (code) => exits.push(code),
      timeoutMs: 30,
      log: () => {},
      logError: (msg) => errors.push(msg),
    });

    controller.trigger("SIGTERM", 0);
    await Bun.sleep(60);

    expect(exits).toEqual([0]);
    expect(errors).toEqual([
      "shutdown timed out after 30ms (SIGTERM); forcing exit",
    ]);
  });

  test("still exits with requested code when destroy rejects", async () => {
    const exits: number[] = [];
    const errors: string[] = [];

    const controller = createShutdownController({
      destroy: async () => {
        throw new Error("socket closed");
      },
      exit: (code) => exits.push(code),
      timeoutMs: 1_000,
      log: () => {},
      logError: (msg) => errors.push(msg),
    });

    controller.trigger("shard_disconnect:4004", 1);
    await Bun.sleep(10);

    expect(exits).toEqual([1]);
    expect(errors).toEqual(["client destroy error: socket closed"]);
  });
});
