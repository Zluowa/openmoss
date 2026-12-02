import { mkdirSync } from "node:fs";
import { join } from "node:path";

/**
 * An empty folder for provider work that belongs to no project, such as listing models. Agent
 * CLIs open the folder they run in as a project; Moss's own folder is the user's home or, in
 * development, the whole checkout.
 */
export function providerNeutralDirectory(stateDir: string): string {
  const directory = join(stateDir, "provider-neutral");
  mkdirSync(directory, { recursive: true });
  return directory;
}
