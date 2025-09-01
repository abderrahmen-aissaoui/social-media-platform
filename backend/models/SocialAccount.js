import mongoose from "mongoose";

const socialAccountSchema = new mongoose.Schema({
  user:        { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  platform:    { type: String, enum: ["facebook", "instagram"], required: true },
  accessToken: { type: String, required: true },
  refreshToken:{ type: String },
  accountId:   { type: String },   // ID Facebook (utilisateur ou page)
  username:    { type: String },   // nom user ou nom de la page
  expiresAt:   { type: Date },
  isPage:      { type: Boolean, default: false },
}, { timestamps: true });

export default mongoose.model("SocialAccount", socialAccountSchema);
