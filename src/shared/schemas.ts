import { z } from 'zod';

// ==========================================
// 1. QUEUE SCHEMAS (New)
// ==========================================
export const QueueItemSchema = z.object({
  postId: z.string(),
  title: z.string(),
  body: z.string(),
  author: z.string(),
  permalink: z.string(),
  // We capture the number of reports to help the UI prioritize risk
  reportCount: z.number().optional().default(1)
});

export type QueueItem = z.infer<typeof QueueItemSchema>;

// ==========================================
// 2. AI ANALYSIS SCHEMAS (Refactored)
// ==========================================

// NEW: The payload sent from Frontend -> Backend to request analysis
export const AnalysisRequestSchema = z.object({
  postId: z.string().min(1, "Post ID is required")
});
export type AnalysisRequest = z.infer<typeof AnalysisRequestSchema>;

export const AIAnalysisSchema = z.object({
  summary: z.string().describe("A concise 1-2 sentence summary of the post's context and potential issues."),
  riskLevel: z.enum(['LOW', 'MEDIUM', 'HIGH']).describe("The qualitative risk level assigned to the post."),
  flags: z.array(z.string()).max(3).describe("Up to 3 specific suspicious indicators found in the post."),
  suggestedAction: z.enum(['APPROVE', 'REMOVE', 'NEEDS_REVIEW']).describe("The recommended moderation action."),
  draftReason: z.string().describe("A drafted, empathetic removal reason to be sent to the user. Leave empty if approving."),
  reasoning: z.string().describe("Internal logical explanation for the moderator explaining WHY this decision was suggested.")
});

export type AIAnalysisData = z.infer<typeof AIAnalysisSchema>;

// The response sent from Backend -> Frontend
export type AnalysisResponse = AIAnalysisData & {
  postId: string;
};

// ==========================================
// 3. MODERATION EXECUTION SCHEMAS (Stateless)
// ==========================================
export const ModerationActionSchema = z.enum(['APPROVE', 'REMOVE']);
export type ModerationAction = z.infer<typeof ModerationActionSchema>;

export const ExecutionPayloadSchema = z.object({
  postId: z.string().min(1, "Post ID is required"),
  action: ModerationActionSchema,
  reason: z.string().optional().describe("Optional removal reason to be posted as a comment.")
});
export type ExecutionPayload = z.infer<typeof ExecutionPayloadSchema>;

export const ExecutionResponseSchema = z.object({
  success: z.boolean(),
  action: ModerationActionSchema.optional(),
  error: z.string().optional()
});
export type ExecutionResponse = z.infer<typeof ExecutionResponseSchema>;