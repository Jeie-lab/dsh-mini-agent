import type { Preset } from "./types";
import { SYSTEM } from "../prompt";

export const defaultPreset: Preset = {
  name: "default",
  system: SYSTEM,
  tools: ["web_search", "fetch_web", "search_images", "run_python", "read_image"]
};
