// backend/routes/social.js
import axios from "axios";
import jwt from "jsonwebtoken";
import crypto from "crypto";

import SocialAccount from "../models/SocialAccount.js";
import ScheduledPost from "../models/ScheduledPost.js";
import { authGuard } from "../middleware/auth.js";

// ----- Facebook config -----
const FB_VERSION = "v19.0";
// Scopes utilisables en mode développeur (pas de review) :
const FB_SCOPES = "pages_show_list,pages_read_engagement,pages_manage_posts";

// Construit l’URL OAuth Facebook
function buildFacebookAuthUrl({ appId, redirectUri, state }) {
  const base = `https://www.facebook.com/${FB_VERSION}/dialog/oauth`;
  const qs = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: FB_SCOPES,
  });
  if (state) qs.set("state", state);
  return `${base}?${qs.toString()}`;
}

export default async function socialRoutes(fastify) {
  // --- Debug env ---
  fastify.get("/debug", async () => ({
    ok: true,
    fbAppIdLoaded: !!process.env.FB_APP_ID,
    redirectUri: process.env.FB_REDIRECT_URI || null,
    appBaseUrl: process.env.APP_BASE_URL || null,
    scopes: FB_SCOPES,
  }));

  // --- 1) Générer l’URL d’autorisation Facebook ---
  fastify.get("/facebook/auth-url", async (request) => {
    const appId = process.env.FB_APP_ID;
    const redirectUri = process.env.FB_REDIRECT_URI;

    const authHeader = request.headers.authorization || "";
    const bearer = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7)
      : null;

    return {
      url: buildFacebookAuthUrl({
        appId,
        redirectUri,
        state: bearer || undefined,
      }),
    };
  });

  // --- 2) Callback OAuth Facebook ---
  fastify.get("/facebook/callback", async (req, reply) => {
    try {
      // Si Facebook renvoie une erreur, on la propage
      if (req.query?.error || req.query?.error_code) {
        return reply.code(400).send({
          error: req.query.error || "Facebook error",
          error_code: req.query.error_code,
          error_message: req.query.error_message,
        });
      }

      const { code, state } = req.query || {};
      if (!code) return reply.code(400).send({ error: "Missing code" });

      const redirectUri = process.env.FB_REDIRECT_URI;

      // Récupérer / vérifier le JWT (state > header)
      const header = req.headers.authorization || "";
      const headerToken = header.startsWith("Bearer ") ? header.slice(7) : null;
      const token = state || headerToken;
      if (!token) return reply.code(401).send({ error: "No token provided" });

      let payload;
      try {
        payload = jwt.verify(token, process.env.JWT_SECRET);
      } catch {
        return reply.code(401).send({ error: "Invalid token" });
      }
      const userId = payload.id;

      // code -> user access_token
      const tokenRes = await axios.get(
        `https://graph.facebook.com/${FB_VERSION}/oauth/access_token`,
        {
          params: {
            client_id: process.env.FB_APP_ID,
            redirect_uri: redirectUri,
            client_secret: process.env.FB_APP_SECRET,
            code,
          },
        }
      );
      const userToken = tokenRes.data.access_token;

      // Profil FB (id + name)
      const profileRes = await axios.get("https://graph.facebook.com/me", {
        params: { fields: "id,name", access_token: userToken },
      });
      const fbUser = profileRes.data;

      // Upsert du compte "utilisateur FB" (isPage: false)
      await SocialAccount.findOneAndUpdate(
        { user: userId, platform: "facebook", accountId: fbUser.id, isPage: false },
        { $set: { accessToken: userToken, username: fbUser.name } },
        { upsert: true, new: true }
      );

      // Récupérer les pages gérées
      const pagesRes = await axios.get(
        `https://graph.facebook.com/${FB_VERSION}/me/accounts`,
        { params: { fields: "id,name,access_token", access_token: userToken } }
      );
      const pages = pagesRes.data?.data || [];

      // Remplacer les pages existantes du user
      await SocialAccount.deleteMany({
        user: userId,
        platform: "facebook",
        isPage: true,
      });

      if (pages.length) {
        await SocialAccount.insertMany(
          pages.map((p) => ({
            user: userId,
            platform: "facebook",
            accessToken: p.access_token,
            accountId: p.id,
            username: p.name,
            isPage: true,
          })),
          { ordered: false }
        );
      }

      return reply.send({
        message: "Facebook connecté et pages importées",
        pagesImported: pages.length,
      });
    } catch (err) {
      return reply.code(500).send({ error: err.message });
    }
  });

  // --- 3) Lister les pages connectées ---
  fastify.get(
    "/facebook/pages",
    { preHandler: authGuard() },
    async (req, reply) => {
      const pages = await SocialAccount.find({
        user: req.user.id,
        platform: "facebook",
        isPage: true,
      }).select("accountId username");
      reply.send({ pages });
    }
  );

  // --- 4) Publier un message sur une page ---
  fastify.post(
    "/facebook/post",
    { preHandler: authGuard() },
    async (req, reply) => {
      try {
        const { pageId, message } = req.body || {};
        if (!pageId || !message)
          return reply.code(400).send({ error: "pageId and message are required" });

        const account = await SocialAccount.findOne({
          user: req.user.id,
          platform: "facebook",
          accountId: pageId,
          isPage: true,
        });
        if (!account) return reply.code(404).send({ error: "Page not connected" });

        const res = await axios.post(
          `https://graph.facebook.com/${FB_VERSION}/${pageId}/feed`,
          null,
          { params: { message, access_token: account.accessToken } }
        );

        reply.send({ postId: res.data.id });
      } catch (err) {
        reply.code(500).send({ error: err.message });
      }
    }
  );

  // --- 5) Programmer un post ---
  fastify.post(
    "/facebook/schedule",
    { preHandler: authGuard() },
    async (req, reply) => {
      try {
        const { pageId, message, publishAt } = req.body || {};
        if (!pageId || !message || !publishAt)
          return reply
            .code(400)
            .send({ error: "pageId, message and publishAt are required" });

        const sched = await ScheduledPost.create({
          user: req.user.id,
          pageId,
          message,
          publishAt,
        });

        reply.send({ scheduledId: sched._id });
      } catch (err) {
        reply.code(500).send({ error: err.message });
      }
    }
  );

  // --- 6) Lister les posts programmés (non publiés) ---
  fastify.get(
    "/facebook/schedule",
    { preHandler: authGuard() },
    async (req, reply) => {
      try {
        const schedules = await ScheduledPost.find({
          user: req.user.id,
          isPublished: false,
        }).sort("publishAt");
        reply.send({ schedules });
      } catch (err) {
        reply.code(500).send({ error: err.message });
      }
    }
  );

  // --- 7) Insights d’une page ---
  fastify.get(
    "/facebook/insights",
    { preHandler: authGuard() },
    async (req, reply) => {
      try {
        const { pageId, since, until } = req.query || {};
        if (!pageId) return reply.code(400).send({ error: "pageId is required" });

        const account = await SocialAccount.findOne({
          user: req.user.id,
          platform: "facebook",
          accountId: pageId,
          isPage: true,
        });
        if (!account) return reply.code(404).send({ error: "Page not connected" });

        const metrics = [
          "page_impressions",
          "page_engaged_users",
          "page_fans",
        ].join(",");

        const res = await axios.get(
          `https://graph.facebook.com/${FB_VERSION}/${pageId}/insights`,
          {
            params: {
              metric: metrics,
              since,
              until,
              access_token: account.accessToken,
            },
          }
        );

        reply.send({ data: res.data.data });
      } catch (err) {
        reply.code(500).send({ error: err.message });
      }
    }
  );

  // --- 8) Mentions (exemple basique via /tagged) ---
  fastify.get(
    "/facebook/mentions",
    { preHandler: authGuard() },
    async (req, reply) => {
      try {
        const { pageId, since, until } = req.query || {};
        if (!pageId) return reply.code(400).send({ error: "pageId is required" });

        const account = await SocialAccount.findOne({
          user: req.user.id,
          platform: "facebook",
          accountId: pageId,
          isPage: true,
        });
        if (!account) return reply.code(404).send({ error: "Page not connected" });

        const res = await axios.get(
          `https://graph.facebook.com/${FB_VERSION}/${pageId}/tagged`,
          { params: { since, until, access_token: account.accessToken } }
        );

        reply.send({ mentions: res.data.data || [] });
      } catch (err) {
        reply.code(500).send({ error: err.message });
      }
    }
  );

  // --- 9) Data Deletion Callback (Facebook Login) ---
  // https://developers.facebook.com/docs/facebook-login/data-deletion
  fastify.post("/facebook/data-deletion", async (req, reply) => {
    try {
      // Facebook envoie généralement "signed_request" (x-www-form-urlencoded)
      // Ici on ne valide pas la signature (optionnel) et on répond un statut.
      const confirmation_code = crypto.randomBytes(8).toString("hex");
      const base = process.env.APP_BASE_URL || "http://localhost:5000";
      const statusUrl = `${base}/data-deletion-status?code=${confirmation_code}`;

      reply.code(200).send({
        url: statusUrl,
        confirmation_code,
        status: "received",
      });
    } catch {
      reply.code(200).send({ confirmation_code: "pending" });
    }
  });
}
