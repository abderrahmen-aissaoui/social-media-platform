// backend/routes/auth.js
import User from "../models/user.js";      // <— Assure-toi que le fichier s'appelle bien user.js
import jwt  from "jsonwebtoken";

export default async function authRoutes(fastify, options) {
  // Inscription
  fastify.post("/register", async (request, reply) => {
    const { name, email, password, role } = request.body;
    if (await User.findOne({ email })) {
      return reply.status(400).send({ error: "Email already exists" });
    }
    const user = new User({ name, email, password, role });
    await user.save();
    reply.send({ message: "User registered successfully" });
  });

  // Connexion
  fastify.post("/login", async (request, reply) => {
    const { email, password } = request.body;

    // Bien utiliser la variable User importée
    const existingUser = await User.findOne({ email });
    if (!existingUser) {
      return reply.status(400).send({ error: "Invalid credentials" });
    }

    const isMatch = await existingUser.comparePassword(password);
    if (!isMatch) {
      return reply.status(400).send({ error: "Invalid credentials" });
    }

    const token = jwt.sign(
      { id: existingUser._id, role: existingUser.role },
      process.env.JWT_SECRET,
      { expiresIn: "1d" }
    );

    reply.send({
      token,
      user: {
        id: existingUser._id,
        name: existingUser.name,
        role: existingUser.role
      }
    });
  });
}
