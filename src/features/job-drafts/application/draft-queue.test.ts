import { describe, expect, it, vi } from "vitest";
import { CANARY } from "../draft-fixtures.testkit";
import { DRAFT_QUEUE_NAME, createDraftQueue, draftPayloadSchema } from "./draft-queue";

const ID = "11111111-1111-4111-8111-111111111111";

describe("draft queue", () => {
  it("sends exactly the two ids, deduplicated by the draft id", async () => {
    const send = vi.fn(async () => undefined);
    await createDraftQueue({ send }).enqueue({ draftId: ID, userId: "user-alice" });
    expect(send).toHaveBeenCalledWith(
      DRAFT_QUEUE_NAME,
      { draftId: ID, userId: "user-alice" },
      { singletonKey: ID },
    );
  });

  it("refuses to send anything else, so profile data cannot ride along", async () => {
    const send = vi.fn(async () => undefined);
    const queue = createDraftQueue({ send });
    await expect(
      queue.enqueue({
        draftId: ID,
        userId: "user-alice",
        profile: { summary: CANARY.name },
      } as never),
    ).rejects.toThrow();
    await expect(queue.enqueue({ draftId: "nope", userId: "u" })).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it("has a strict payload schema", () => {
    expect(draftPayloadSchema.safeParse({ draftId: ID, userId: "u", extra: 1 }).success).toBe(
      false,
    );
    expect(draftPayloadSchema.safeParse({ draftId: ID, userId: "u" }).success).toBe(true);
  });
});
