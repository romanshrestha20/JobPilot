import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const revalidatePath = vi.fn();
const service = {
  addMyExperience: vi.fn(),
  updateMyExperience: vi.fn(),
  removeMyExperience: vi.fn(),
  addMyEducation: vi.fn(),
  updateMyEducation: vi.fn(),
  removeMyEducation: vi.fn(),
  addMyProject: vi.fn(),
  updateMyProject: vi.fn(),
  removeMyProject: vi.fn(),
};

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/features/identity/server", () => ({ requireUser }));
vi.mock("./index", () => service);

const experience = await import("./experience/actions");
const education = await import("./education/actions");
const projects = await import("./projects/actions");

const alice = { id: "user-alice" };
const id = "3f0c2d1e-5b8a-4c7e-9a41-0d6f2b7e8c19";

const cases = [
  {
    name: "experience",
    add: experience.addExperienceAction,
    update: experience.updateExperienceAction,
    remove: experience.deleteExperienceAction,
    service: ["addMyExperience", "updateMyExperience", "removeMyExperience"] as const,
    fields: { kind: "job", title: "Developer", organisation: "Acme", startMonth: "2024-05" },
    dto: { id, kind: "job", title: "Developer", organisation: "Acme", startMonth: "2024-05" },
    added: "Added Developer.",
  },
  {
    name: "education",
    add: education.addEducationAction,
    update: education.updateEducationAction,
    remove: education.deleteEducationAction,
    service: ["addMyEducation", "updateMyEducation", "removeMyEducation"] as const,
    fields: { institution: "Aalto" },
    dto: { id, institution: "Aalto" },
    added: "Added Aalto.",
  },
  {
    name: "projects",
    add: projects.addProjectAction,
    update: projects.updateProjectAction,
    remove: projects.deleteProjectAction,
    service: ["addMyProject", "updateMyProject", "removeMyProject"] as const,
    fields: { name: "Route planner" },
    dto: { id, name: "Route planner" },
    added: "Added Route planner.",
  },
];

function form(entries: Record<string, string | undefined>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries))
    if (value !== undefined) data.append(key, value);
  return data;
}

beforeEach(() => {
  for (const fn of [requireUser, revalidatePath, ...Object.values(service)]) fn.mockReset();
  requireUser.mockResolvedValue(alice);
});

describe.each(cases)("$name actions", (c) => {
  const [addFn, updateFn, removeFn] = c.service.map((name) => service[name]);
  const idle = { status: "idle", values: {} } as never;

  it("rejects signed-out requests before any operation", async () => {
    requireUser.mockRejectedValue(new Error("NEXT_REDIRECT:/sign-in"));

    await expect(c.add(idle, form(c.fields))).rejects.toThrow("NEXT_REDIRECT");
    await expect(c.update(idle, form({ ...c.fields, id }))).rejects.toThrow("NEXT_REDIRECT");
    await expect(c.remove(form({ id }))).rejects.toThrow("NEXT_REDIRECT");
    for (const fn of [addFn, updateFn, removeFn]) expect(fn).not.toHaveBeenCalled();
  });

  it("adds for the session user with only the named fields, then resets the form", async () => {
    addFn.mockResolvedValue({ ok: true, entry: c.dto });

    const state = await c.add(idle, form({ ...c.fields, userId: "user-mallory", id }));

    expect(addFn).toHaveBeenCalledWith(
      alice,
      expect.not.objectContaining({ userId: expect.anything() }),
    );
    expect(addFn.mock.calls[0][1]).not.toHaveProperty("id");
    expect(state).toMatchObject({ status: "success", message: c.added });
    expect(Object.values(state.values).every((value) => value === "" || value === "job")).toBe(
      true,
    );
    expect(revalidatePath).toHaveBeenCalledWith("/profile");
  });

  it("keeps the entered values and maps field errors", async () => {
    addFn.mockResolvedValue({
      ok: false,
      reason: "invalid",
      errors: [{ path: ["endMonth"], message: "The end month cannot be before the start month." }],
    });

    const state = await c.add(idle, form(c.fields));

    expect(state).toMatchObject({
      status: "error",
      values: c.fields,
      fieldErrors: { endMonth: "The end month cannot be before the start month." },
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("shows the limit as a form error", async () => {
    addFn.mockResolvedValue({ ok: false, reason: "limit_reached" });
    const state = await c.add(idle, form(c.fields));
    expect(state).toMatchObject({ status: "error", values: c.fields });
    expect(state.status === "error" && state.formError).toMatch(/Remove one to add another/);
  });

  it("passes the untrusted id to the service and reports a missing entry plainly", async () => {
    updateFn.mockResolvedValue({ ok: false, reason: "not_found" });

    const state = await c.update(idle, form({ ...c.fields, id: "someone-elses" }));

    expect(updateFn).toHaveBeenCalledWith(alice, "someone-elses", expect.any(Object));
    expect(state.status === "error" && state.formError).toMatch(/no longer exists/);
    expect(revalidatePath).toHaveBeenCalledWith("/profile");
  });

  it("removes for the session user only", async () => {
    removeFn.mockResolvedValue(false);
    await c.remove(form({ id, userId: "user-mallory" }));
    expect(removeFn).toHaveBeenCalledWith(alice, id);
    await c.remove(form({}));
    expect(removeFn).toHaveBeenLastCalledWith(alice, "");
  });
});
