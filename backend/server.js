// backend/server.js
import Fastify from "fastify";
import dotenv from "dotenv";
import mongoose from "mongoose";
import cors from "@fastify/cors";
import axios from "axios";
import cron from "node-cron";

import authRoutes    from "./routes/auth.js";
import socialRoutes  from "./routes/social.js";
import ScheduledPost from "./models/ScheduledPost.js";
import SocialAccount from "./models/SocialAccount.js";

// 1) Charger .env (assure-toi que le fichier est bien dans backend/.env)
dotenv.config();

const logPrefix = "[BOOT]";
const { MONGO_URI, PORT, HOST, FB_APP_ID, FB_REDIRECT_URI } = process.env;
console.log(`${logPrefix} Working dir:`, process.cwd());
console.log(`${logPrefix} FB_APP_ID:`, FB_APP_ID || "(absent)");
console.log(`${logPrefix} FB_REDIRECT_URI:`, FB_REDIRECT_URI || "(absente)");

// 2) Vérifier les variables critiques (nécessaires au boot)
if (!MONGO_URI) {
  console.error(`${logPrefix} Variable d'env manquante: MONGO_URI (dans backend/.env)`);
  process.exit(1);
}
// Les variables Facebook sont vérifiées à l'usage des routes social.

// 3) Créer l’instance Fastify
const fastify = Fastify({ logger: true });

// 4) CORS
await fastify.register(cors, {
  origin: true, // en prod: mets ici ton domaine (ex: https://monapp.com)
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
});

// 5) Connexion MongoDB
try {
  await mongoose.connect(MONGO_URI);
  fastify.log.info(`${logPrefix} MongoDB connecté`);
} catch (err) {
  fastify.log.error(`${logPrefix} Échec connexion MongoDB: ${err.message}`);
  process.exit(1);
}

// 6) Enregistrer les routes
fastify.register(authRoutes,   { prefix: "/api/auth" });
fastify.register(socialRoutes, { prefix: "/api/social" });

// 7) Healthcheck
fastify.get("/", async () => ({ status: "Backend Running" }));

// 8) Debug: imprimer l’arbre des routes au démarrage
fastify.ready().then(() => {
  fastify.log.info("\n" + fastify.printRoutes());
});

// 9) Cron: publication auto des posts programmés (chaque minute)
cron.schedule("* * * * *", async () => {
  try {
    const now = new Date();
    const toPublish = await ScheduledPost.find({
      publishAt:   { $lte: now },
      isPublished: false,
    });

    for (const sched of toPublish) {
      try {
        // Récupérer le token de la page
        const account = await SocialAccount.findOne({
          user:      sched.user,
          platform:  "facebook",
          accountId: sched.pageId,
        });
        if (!account) {
          fastify.log.warn(`Cron: token introuvable pour page ${sched.pageId} (sched ${sched._id})`);
          continue;
        }

        // Publier via Graph API
        const res = await axios.post(
          `https://graph.facebook.com/v19.0/${sched.pageId}/feed`,
          null,
          {
            params: {
              message:      sched.message,
              access_token: account.accessToken,
            },
          }
        );

        // Marquer comme publié
        sched.isPublished = true;
        sched.postId = res.data.id;
        await sched.save();

        fastify.log.info(`Post schedulé publié: ${sched._id} -> ${res.data.id}`);
      } catch (err) {
        fastify.log.error(`Erreur cron publish (${sched._id}): ${err.message}`);
      }
    }
  } catch (err) {
    fastify.log.error(`Erreur tâche cron: ${err.message}`);
  }
});

// 10) Gestion basique des erreurs non-captées
process.on("unhandledRejection", (reason) => {
  fastify.log.error(`UnhandledRejection: ${reason}`);
});
process.on("uncaughtException", (err) => {
  fastify.log.error(`UncaughtException: ${err?.message}`);
});

// 11) Lancer le serveur
const start = async () => {
  try {
    const port = Number(PORT || 5000);
    const host = HOST || "0.0.0.0"; // utile pour éviter soucis IPv6 sur Windows
    await fastify.listen({ port, host });
    fastify.log.info(`Server listening on http://${host}:${port}`);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};
start();
