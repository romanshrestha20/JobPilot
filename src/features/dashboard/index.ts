import "server-only";
import { db } from "@/lib/db";
import { createDashboardRepository } from "./repository";

const repository = createDashboardRepository(db);

export const getMyDashboard = (user: { id: string }) => repository.getForUser(user.id);
export type { DashboardStats } from "./repository";
