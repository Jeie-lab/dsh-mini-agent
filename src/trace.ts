import { appendFileSync, mkdirSync } from "node:fs";

const DIR = "logs";
mkdirSync(DIR, { recursive: true });

const FILE = `${DIR}/agent-${new Date().toISOString().slice(0, 10)}.log`;

export function trace(kind: string, data: any) {
  const time = new Date().toISOString();
  appendFileSync(FILE, `[${time}] ${kind} ${JSON.stringify(data)}\n`, "utf8");
  return FILE;
}
