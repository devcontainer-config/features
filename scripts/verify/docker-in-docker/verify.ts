import { z } from "zod";

import { components } from "@/scripts/tasks/features/docker-in-docker/generateConfig.js";

import { parseVerifyArguments, requireSmokeTarget, targetSchema } from "../arguments.js";
import { lifecycle } from "../lifecycle.js";
import { runSuite } from "../run.js";
import { scenarios, scenarioSelectionSchema } from "./scenarios.js";
import { selection } from "./selection.js";

export const verify = async (argv: string[]): Promise<void> => {
  const { options, scenarios: requested, component, version } = await parseVerifyArguments(argv);
  const selected = scenarioSelectionSchema.parse(requested);
  const target = targetSchema(z.enum(components)).parse({ component, version });
  requireSmokeTarget(selected, target);
  const derived = await selection.derive(options.channel, options.prefix, target);
  console.log(
    `>>> verify docker-in-docker: selection engine=${derived.components.engine.key} buildx=${derived.components.buildx.key} compose=${derived.components.compose.key} bundle=${derived.components.bundle.key}`,
  );

  await runSuite({
    ...options,
    name: "docker-in-docker",
    create: (root) =>
      selected.map((name) =>
        scenarios.create(name, {
          selection: derived,
          target,
          workspace: lifecycle.workspaceAt(root, name),
          force: options.force,
        }),
      ),
  });
};
