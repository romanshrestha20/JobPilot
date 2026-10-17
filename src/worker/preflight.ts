/**
 * Imported first by `index.ts`, so an invalid configuration (for example the demo provider
 * outside an explicit development or test environment) stops the process before the database,
 * the queue or the provider is touched.
 */
import { configurationProblems } from "./configuration";

const problems = configurationProblems(process.env);
if (problems.length > 0) {
  console.error(
    JSON.stringify({
      level: "error",
      event: "worker.invalid_configuration",
      code: "invalid_configuration",
      problems,
    }),
  );
  process.exit(1);
}
