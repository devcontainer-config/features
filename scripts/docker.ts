import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

import { $ } from "execa";

const daemonLogPath = "/var/log/docker-in-docker.log";
const intervalMs = 100;
const timeoutMs = 60_000;

const $$docker = $({ reject: false, stdout: "ignore", stderr: "ignore", timeout: 10_000 });

const daemonLog = async (): Promise<string> => {
  try {
    return await readFile(daemonLogPath, "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return `${daemonLogPath} does not exist`;
    }
    throw error;
  }
};

// A feature entrypoint starts the dev container's Docker daemon alongside the container
// command, so the daemon can still be starting when the command runs.
export const waitForDocker = async (): Promise<void> => {
  const deadline = performance.now() + timeoutMs;
  while (true) {
    const { exitCode } = await $$docker`docker info`;
    if (exitCode === 0) {
      return;
    }
    if (performance.now() >= deadline) {
      throw new Error(
        `The Docker daemon did not answer within ${timeoutMs} ms\n${daemonLogPath}:\n${await daemonLog()}`,
      );
    }
    await delay(intervalMs);
  }
};
