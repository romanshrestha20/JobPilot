import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type TestDatabase, connectTestDatabase, createTestUser } from "@/test/integration-db";
import { createJobRepository } from "../repository";
import { jobPosting } from "../schema";
import { createJobService } from "../service";
import { createProvenanceSigner } from "./provenance";

let db: TestDatabase;
let close: () => Promise<void>;
let alice: { id: string };
let bob: { id: string };
const signer = createProvenanceSigner("integration-secret-0123456789-abcdefghij");
const link = "https://boards.greenhouse.io/acme/jobs/4012345";
const values = {
  title: "Backend Engineer",
  company: "Acme",
  sourceUrl: link,
  description: "Build services.",
};

beforeAll(async () => {
  ({ db, close } = await connectTestDatabase());
  alice = await createTestUser(db, "import-alice");
  bob = await createTestUser(db, "import-bob");
});

afterAll(async () => {
  for (const user of [alice, bob]) await db.execute(sql`delete from "user" where id = ${user.id}`);
  await close();
});

describe("saving an imported job (ADR 0018)", () => {
  it("keeps the import source and time only with a valid proof for this user and link", async () => {
    const service = createJobService(createJobRepository(db));
    const token = signer.sign(alice.id, "greenhouse", link);

    const imported = await service.createMyJob(alice, values, {
      allowDuplicate: true,
      verifyImport: (url) => signer.verify(alice.id, url, token),
    });
    expect(imported.ok && imported.job.importSource).toBe("greenhouse");
    expect(imported.ok && imported.job.importedAt).toBeInstanceOf(Date);

    // Bob replaying Alice's proof, and a form whose link was changed, save manual jobs.
    const replayed = await service.createMyJob(bob, values, {
      allowDuplicate: true,
      verifyImport: (url) => signer.verify(bob.id, url, token),
    });
    const edited = await service.createMyJob(
      alice,
      { ...values, sourceUrl: "https://boards.greenhouse.io/acme/jobs/999" },
      { allowDuplicate: true, verifyImport: (url) => signer.verify(alice.id, url, token) },
    );
    expect(replayed.ok && replayed.job.importSource).toBeNull();
    expect(edited.ok && edited.job.importSource).toBeNull();
  });

  it("refuses a half-set or unknown provenance in the database", async () => {
    const insert = (row: Record<string, unknown>) =>
      db
        .insert(jobPosting)
        .values({ userId: alice.id, title: "t", company: "c", description: "d", ...row });
    await expect(insert({ importSource: "greenhouse" })).rejects.toThrow();
    await expect(insert({ importSource: "linkedin", importedAt: new Date() })).rejects.toThrow();
    const rows = await db.select().from(jobPosting).where(eq(jobPosting.userId, alice.id));
    expect(rows.every((r) => (r.importSource === null) === (r.importedAt === null))).toBe(true);
  });
});
