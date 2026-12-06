import { appendFileSync, mkdirSync } from "node:fs";

const DIR = "logs";
mkdirSync(DIR, { recursive: true });

const FILE = `${DIR}/agent-${new Date().toISOString().slice(0, 10)}.log`;
const KEEP = Number(process.env.KEEP_MSGS ?? 16);

export class Session {
  messages: any[];

  constructor(system: string) {
    this.messages = [{ role: "system", content: system }];
  }

  push(msg: any) {
    this.messages.push(msg);
  }

  record(kind: string, data: any) {
    const time = new Date().toISOString();
    appendFileSync(FILE, `[${time}] ${kind} ${JSON.stringify(data)}\n`, "utf8");
  }

  trim() {
    const m = this.messages;
    if (m.length <= KEEP) return;
    let cut = m.length - KEEP;
    while (cut < m.length && m[cut].role === "tool") cut++;
    m.splice(1, cut - 1);
  }

  get logFile() {
    return FILE;
  }
}
