import type { CandidateDataProvider } from "./provider-policy";

export type FakeCandidateProvider = {
  readonly provider: CandidateDataProvider;
  readonly calls: readonly string[];
  generate(input: string): Promise<unknown>;
};

export function createFakeCandidateProvider(
  response: unknown,
  provider: CandidateDataProvider = "ollama",
): FakeCandidateProvider {
  const calls: string[] = [];
  return {
    provider,
    calls,
    async generate(input: string) {
      calls.push(input);
      return response;
    },
  };
}
