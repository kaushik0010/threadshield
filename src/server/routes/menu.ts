import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';

export const menu = new Hono();

menu.post('/install', async () => {
  try {
    const { subredditId, userId } = context;

    if (!subredditId || !userId) {
      return new Response(null, { status: 200 });
    }

    const dashboardCacheKey = `threadshield_dashboard_${subredditId}`;
    let dashboardId = await redis.get(dashboardCacheKey);

    // ==========================================
    // CASE 1: THREADSHIELD IS ALREADY INSTALLED
    // ==========================================
    if (dashboardId) {
      try {
        // Fetch the live post to grab its fresh permalink
        const existingPost = await reddit.getPostById(dashboardId as `t3_${string}`);
        
        // Drop a temporary, direct warp link notification for the moderator
        await reddit.submitComment({
          id: dashboardId as `t3_${string}`,
          text: `🛡️ **ThreadShield Status Check**\n\nThe AI Moderation Workstation is already active in this community!\n\n👉 [**Click Here to Open Your Workstation Console**](https://reddit.com${existingPost.permalink})`
        });

        // Exit immediately without making a duplicate post
        return new Response(null, { status: 200 });

      } catch (e) {
        // Self-Healing: The post was deleted from Reddit, so clean our cache
        await redis.del(dashboardCacheKey);
        dashboardId = undefined; 
      }
    }

    // ==========================================
    // CASE 2: FIRST-TIME FRESH INSTALLATION
    // ==========================================
    if (!dashboardId) {
      const subreddit = await reddit.getSubredditById(subredditId);
      if (!subreddit) {
        return new Response(null, { status: 200 });
      }

      const postOptions: any = {
        title: 'ThreadShield Moderation Workstation',
        subredditName: subreddit.name,
        entry: 'default'
      };
      
      const newPost = await reddit.submitCustomPost(postOptions);
      dashboardId = newPost.id;

      await newPost.lock();
      await reddit.remove(dashboardId as `t3_${string}`, false);

      // Send the official setup confirmation comment
      const confirmationComment = await reddit.submitComment({
        id: dashboardId as `t3_${string}`,
        text: `🛡️ **ThreadShield Installation Successful!**\n\nYour permanent AI Moderation Workstation has been initialized and secured. You can access this console at any time directly through this post container.`
      });

      try {
        await confirmationComment.distinguish(true); // Sticky it
      } catch (e) {
        console.warn('Could not distinguish sticky comment:', e);
      }

      await redis.set(dashboardCacheKey, dashboardId);
    }

    return new Response(null, { status: 200 });

  } catch (error) {
    console.error('ThreadShield Installer Error:', error);
    return new Response(null, { status: 200 });
  }
});