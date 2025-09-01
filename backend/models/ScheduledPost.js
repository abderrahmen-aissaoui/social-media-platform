// backend/models/ScheduledPost.js
import mongoose from "mongoose";

const ScheduledPostSchema = new mongoose.Schema({
  user:        { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  pageId:      { type: String, required: true },
  message:     { type: String, required: true },
  publishAt:   { type: Date,   required: true },
  isPublished: { type: Boolean, default: false },
  postId:      { type: String }, // id retourné par FB après publication
});

export default mongoose.model("ScheduledPost", ScheduledPostSchema);
