"use server";

import { revalidatePath } from "next/cache";

import { updateUserConfig, type ModelProvider } from "@/lib/data";

/** Writes `model_provider` to user-config.json. Every model call reads it fresh. */
export async function setModelProviderAction(provider: ModelProvider): Promise<ModelProvider> {
  const next: ModelProvider = provider === "claude" ? "claude" : "local";
  updateUserConfig({ model_provider: next });
  revalidatePath("/", "layout");
  return next;
}
