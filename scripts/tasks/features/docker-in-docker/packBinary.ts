import path from "node:path";

import { projectRoot, workspaces } from "@/scripts/project.js";

import type { Rid } from "../architecture.js";
import { ensureFeatureBinary } from "../featureBinary.js";

const csproj = path.resolve(projectRoot, "features/docker-in-docker/Feature/Feature.csproj");

const packPath = (rid: Rid): string => path.join(workspaces, "bin/docker-in-docker/Feature", rid);

export const packFeatureBinary = (rid: Rid, force: boolean): Promise<string> =>
  ensureFeatureBinary(csproj, packPath(rid), rid, force);
