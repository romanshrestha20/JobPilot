"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requestAccountDeletion } from "@/features/account-deletion";
import { requireUser } from "@/features/identity/server";
import { isFreshSession } from "@/lib/auth-config";
import { getSignInMethods } from "@/lib/authz";

export async function scheduleAccountDeletion(formData: FormData) {
  if (z.string().safeParse(formData.get("confirmation")).data !== "DELETE") {
    redirect("/account?error=confirmation");
  }
  const requestHeaders = await headers();
  const methods = await getSignInMethods(requestHeaders);
  if (!methods || !isFreshSession(methods.sessionCreatedAt)) {
    redirect("/account?error=recent-sign-in");
  }
  const currentUser = await requireUser();
  await requestAccountDeletion(currentUser.id);
  redirect("/sign-in?deletion=scheduled");
}
