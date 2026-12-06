import { Session } from "./session";
import { runLoop } from "./agent-loop";
import type { Ev } from "./agent-loop";
import { schemasFor } from "./tools";
import { getPreset } from "../presets";
import type { Preset } from "../presets/types";

export type { Ev };

export class Agent {
  readonly preset: Preset;
  private session: Session;
  private schemas: any[];

  constructor(presetName?: string) {
    this.preset = getPreset(presetName);
    this.session = new Session(this.preset.system);
    this.schemas = schemasFor(this.preset.tools);
  }

  get logFile() {
    return this.session.logFile;
  }

  async run(userText: string, onEvent: (e: Ev) => void = () => {}) {
    return runLoop(this.session, userText, onEvent, {
      schemas: this.schemas,
      maxStep: this.preset.maxStep ?? Number(process.env.MAX_STEP ?? 6)
    });
  }
}
