import { z } from "zod";

export const PlanSchema = z.object({
  goal: z.string(),
  rationale: z.string(),
  groups: z.array(
    z.object({
      action: z.enum(["create", "update", "delete"]),
      groupId: z.number().optional(),
      windowId: z.number().optional(),
      title: z.string().optional(),
      color: z.string().optional(),
      collapsed: z.boolean().optional(),
      tabIds: z.array(z.number()).optional()
    })
  ),
  tabMoves: z.array(
    z.object({
      tabId: z.number(),
      toWindowId: z.number().optional(),
      toIndex: z.number().optional()
    })
  ),
  tabGroupMoves: z.array(
    z.object({
      tabId: z.number(),
      groupId: z.number()
    })
  ),
  tabClosures: z.array(
    z.object({
      tabId: z.number(),
      reason: z.string().optional(),
      requiresConfirmation: z.boolean()
    })
  )
}).superRefine((plan, ctx) => {
  plan.groups.forEach((group, index) => {
    if (group.action === "create") {
      if (!group.tabIds || group.tabIds.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "groups.create requires non-empty tabIds",
          path: ["groups", index, "tabIds"]
        });
      }
    }
  });
});

export type PlanSchemaType = z.infer<typeof PlanSchema>;
