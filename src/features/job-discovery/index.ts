export { createArbeitnowProvider } from "./arbeitnow";
export { createRemotiveProvider } from "./remotive";
import { createArbeitnowProvider } from "./arbeitnow";
import { createRemotiveProvider } from "./remotive";
import type { DiscoveryProvider, JobDiscoveryProvider } from "./types";

export function createDiscoveryProvider(provider: DiscoveryProvider): JobDiscoveryProvider {
  return provider === "arbeitnow" ? createArbeitnowProvider() : createRemotiveProvider();
}
export type {
  DiscoveredJob,
  DiscoveryProvider,
  JobDiscoveryProvider,
  JobDiscoveryQuery,
  JobDiscoveryResult,
} from "./types";
export { DISCOVERY_PROVIDERS, discoveredJobSchema } from "./types";
