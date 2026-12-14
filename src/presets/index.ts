import { defaultPreset } from "./default";
import { minimalPreset } from "./minimal";
import { benchPreset } from "./bench";
import type { Preset } from "./types";

const ALL: Preset[] = [defaultPreset, minimalPreset, benchPreset];

export const presetNames = ALL.map((p) => p.name);

export function getPreset(name?: string): Preset {
  const want = name ?? process.env.PRESET ?? "default";
  return ALL.find((p) => p.name === want) ?? defaultPreset;
}
