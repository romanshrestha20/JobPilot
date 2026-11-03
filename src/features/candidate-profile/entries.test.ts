import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { type EntryRepository, createEntryService } from "./entries";

type Row = { id: string; userId: string; name: string };

/** Follows the SQL rules: every operation is scoped by owner, and the cap is per user. */
function memoryRepository(cap: number): EntryRepository<{ name: string }, Row> & { rows: Row[] } {
  const rows: Row[] = [];
  return {
    rows,
    async listByUserId(userId) {
      return rows.filter((row) => row.userId === userId);
    },
    async create(userId, data) {
      if (rows.filter((row) => row.userId === userId).length >= cap) {
        return { ok: false, reason: "limit_reached" };
      }
      const row = { id: randomUUID(), userId, ...data };
      rows.push(row);
      return { ok: true, entry: row };
    },
    async update(userId, id, data) {
      const row = rows.find((candidate) => candidate.id === id && candidate.userId === userId);
      if (!row) return null;
      Object.assign(row, data);
      return row;
    },
    async delete(userId, id) {
      const index = rows.findIndex((row) => row.id === id && row.userId === userId);
      if (index === -1) return false;
      rows.splice(index, 1);
      return true;
    },
  };
}

function setup(cap = 2) {
  const repository = memoryRepository(cap);
  const service = createEntryService({
    schema: z.strictObject({ name: z.string().min(1) }),
    repository,
    toDto: ({ id, name }: Row) => ({ id, name }),
  });
  return { repository, service };
}

const alice = { id: "user-alice" };
const bob = { id: "user-bob" };

describe("createEntryService", () => {
  it("adds for the given user and returns a DTO without the owner", async () => {
    const { repository, service } = setup();
    const result = await service.add(alice, { name: "First" });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entry).not.toHaveProperty("userId");
    expect(repository.rows[0].userId).toBe(alice.id);
  });

  it("rejects invalid input, including client-supplied ownership, before any write", async () => {
    const { repository, service } = setup();
    const result = await service.add(alice, { name: "x", userId: bob.id });

    expect(result).toMatchObject({ ok: false, reason: "invalid" });
    expect(repository.rows).toHaveLength(0);
  });

  it("reports the limit", async () => {
    const { service } = setup(1);
    await service.add(alice, { name: "One" });
    await expect(service.add(alice, { name: "Two" })).resolves.toEqual({
      ok: false,
      reason: "limit_reached",
    });
    // The cap is per user.
    await expect(service.add(bob, { name: "One" })).resolves.toMatchObject({ ok: true });
  });

  it("treats a malformed, missing and foreign id alike", async () => {
    const { service } = setup();
    const added = await service.add(alice, { name: "Alice's" });
    if (!added.ok) throw new Error("setup failed");

    for (const id of ["not-a-uuid", randomUUID(), added.entry.id]) {
      await expect(service.update(bob, id, { name: "Taken" })).resolves.toEqual({
        ok: false,
        reason: "not_found",
      });
      await expect(service.remove(bob, id)).resolves.toBe(false);
    }
    await expect(service.list(alice)).resolves.toEqual([{ id: added.entry.id, name: "Alice's" }]);
  });

  it("updates and removes the owner's entry", async () => {
    const { service } = setup();
    const added = await service.add(alice, { name: "Old" });
    if (!added.ok) throw new Error("setup failed");

    await expect(service.update(alice, added.entry.id, { name: "New" })).resolves.toEqual({
      ok: true,
      entry: { id: added.entry.id, name: "New" },
    });
    await expect(service.update(alice, added.entry.id, { name: "" })).resolves.toMatchObject({
      ok: false,
      reason: "invalid",
    });
    await expect(service.remove(alice, added.entry.id)).resolves.toBe(true);
    await expect(service.list(alice)).resolves.toEqual([]);
  });
});
