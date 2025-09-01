import jwt from "jsonwebtoken";

export function authGuard(roles = []) {
  return async (request, reply) => {
    try {
      const authHeader = request.headers.authorization;
      if (!authHeader) {
        return reply.status(401).send({ error: "No token provided" });
      }
      const token = authHeader.split(" ")[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      if (roles.length && !roles.includes(decoded.role)) {
        return reply.status(403).send({ error: "Access denied" });
      }

      request.user = decoded;
    } catch {
      return reply.status(401).send({ error: "Invalid token" });
    }
  };
}
