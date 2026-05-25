import { Hono } from 'hono';
import { context, reddit, settings } from '@devvit/web/server';
import { GoogleGenAI, Type } from '@google/genai';
import { 
  AIAnalysisSchema, 
  ExecutionPayloadSchema,
  AnalysisRequestSchema,
  type QueueItem,
  type AnalysisResponse,
  type ExecutionResponse 
} from '../../shared/schemas';

export const api = new Hono();

// ==========================================
// 1. QUEUE HYDRATION (New Pull Architecture)
// ==========================================
api.get('/queue', async (c) => {
  const { subredditId } = context;

  if (!subredditId) {
    return c.json({ error: 'Unauthorized: Missing community context.' }, 401);
  }

  try {
    const subreddit = await reddit.getSubredditById(subredditId);
    
    // FIX 1: Explicitly guarantee to TypeScript that the subreddit exists
    if (!subreddit) {
      return c.json({ error: 'Subreddit context missing.' }, 404);
    }

    const modQueueListing = await reddit.getModQueue({ 
      subreddit: subreddit.name,
      limit: 15,
      type: 'post' 
    }).all();

    const normalizedQueue: QueueItem[] = [];

    for (const item of modQueueListing) {
      normalizedQueue.push({
        postId: item.id,
        title: item.title || "Untitled Post",
        body: item.body || "No text body provided.",
        author: item.authorName || "unknown_user",
        permalink: item.permalink,
        // FIX 2: We drop the report count lookup to preserve extreme performance
        reportCount: 1
      });
    }

    return c.json(normalizedQueue, 200);

  } catch (error) {
    console.error('ThreadShield Queue Hydration Error:', error);
    return c.json({ error: 'Failed to fetch moderation queue.' }, 500);
  }
});

// ==========================================
// 2. STATELESS AI ANALYSIS
// ==========================================
// CHANGED from GET to POST: The frontend now sends the explicit postId
api.post('/analysis', async (c) => {
  const { userId } = context;

  if (!userId) {
    return c.json({ error: 'Unauthorized: Missing moderator context' }, 401);
  }

  try {
    const body = await c.req.json();
    const { postId } = AnalysisRequestSchema.parse(body);

    // Fetch the post fresh from Reddit to ensure we have the latest content
    const post = await reddit.getPostById(postId as `t3_${string}`);
    
    const apiKey = await settings.get('GEMINI_API_KEY') as string;
    if (!apiKey) {
      return c.json({ error: 'AI configuration error. Contact administrator.' }, 500);
    }
    
    const ai = new GoogleGenAI({ apiKey });

    const prompt = `
      You are ThreadShield, an expert Reddit moderation copilot. 
      Analyze the following Reddit post for rule violations, spam, phishing, or toxicity.
      
      Post Title: "${post.title}"
      Post Body: "${post.body || "No text body provided."}"
      
      Provide your analysis strictly according to the requested JSON schema.
    `;

    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview', 
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            riskLevel: { type: Type.STRING, enum: ['LOW', 'MEDIUM', 'HIGH'] },
            flags: { type: Type.ARRAY, items: { type: Type.STRING } },
            suggestedAction: { type: Type.STRING, enum: ['APPROVE', 'REMOVE', 'NEEDS_REVIEW'] },
            draftReason: { type: Type.STRING },
            reasoning: { type: Type.STRING }
          },
          required: ["summary", "riskLevel", "flags", "suggestedAction", "draftReason", "reasoning"]
        }
      }
    });

    const rawAiData = JSON.parse(response.text || '{}');
    const validatedAiAnalysis = AIAnalysisSchema.parse(rawAiData);

    const finalPayload: AnalysisResponse = {
      postId: postId,
      ...validatedAiAnalysis
    };

    return c.json(finalPayload, 200);

  } catch (error: any) {
    console.error('ThreadShield AI/API Error:', error);
    if (error.name === 'ZodError') {
      return c.json({ error: 'Invalid analysis request payload.' }, 400);
    }
    return c.json({ error: 'Failed to generate moderation analysis.' }, 500);
  }
});

// ==========================================
// 3. STATELESS MODERATION EXECUTION
// ==========================================
api.post('/moderate', async (c) => {
  const { userId } = context;

  if (!userId) {
    return c.json({ error: 'Unauthorized: Missing moderator context.' }, 401);
  }

  try {
    const body = await c.req.json();
    const validatedPayload = ExecutionPayloadSchema.parse(body);
    const { postId, action, reason } = validatedPayload;

    const typedPostId = postId as `t3_${string}`;

    if (action === 'APPROVE') {
      await reddit.approve(typedPostId);
    } 
    else if (action === 'REMOVE') {
      await reddit.remove(typedPostId, false);
      
      if (reason && reason.trim().length > 0) {
        const comment = await reddit.submitComment({ 
          id: typedPostId, 
          text: `**ThreadShield Removal Reason:**\n\n${reason}` 
        });
        
        try {
          await comment.distinguish(true);
        } catch (distinguishError) {
          console.warn('Could not distinguish comment:', distinguishError);
        }
      }
    }

    // NOTICE: Redis cleanup is permanently gone! The backend is fully stateless.

    const responsePayload: ExecutionResponse = { 
      success: true, 
      action 
    };
    
    return c.json(responsePayload, 200);

  } catch (error: any) {
    console.error('ThreadShield Execution Error:', error);
    if (error.name === 'ZodError') {
      return c.json({ error: 'Invalid moderation payload submitted from UI.' }, 400);
    }
    return c.json({ error: 'Reddit API failed to execute moderation action.' }, 500);
  }
});