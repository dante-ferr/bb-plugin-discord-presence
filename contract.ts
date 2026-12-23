import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const discordActivitySchema = z
  .object({
    details: z.string().min(2).max(128),
    state: z.string().min(2).max(128),
    timestamps: z
      .object({
        start: z.number().int().positive(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const hostContract = defineRpcContract({
  setPresence: {
    input: z
      .object({
        clientId: z.string().regex(/^\d{17,20}$/),
        activity: discordActivitySchema.nullable(),
      })
      .strict(),
    output: z
      .object({
        connected: z.boolean(),
        socketPath: z.string().nullable(),
        error: z.string().nullable(),
      })
      .strict(),
  },
  clearPresence: {
    input: z.null(),
    output: z
      .object({
        cleared: z.boolean(),
      })
      .strict(),
  },
  probe: {
    experimental_retryable: true,
    input: z.null(),
    output: z
      .object({
        socketPath: z.string().nullable(),
      })
      .strict(),
  },
});
