"use server";

import { singleAllocate } from "../events/[id]/actions";

// Keep the former entry point consistent with student account creation and quota checks.
export async function createAllocation(formData: FormData) {
  return singleAllocate(String(formData.get("event_id") ?? ""), String(formData.get("student_email") ?? ""),
    String(formData.get("cpfPrefix") ?? ""), Number(formData.get("total_quota")));
}
