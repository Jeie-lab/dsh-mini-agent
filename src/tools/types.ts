export type Tool = {
  name: string;
  description: string;
  parameters: any;
  timeoutMs?: number;
  run: (args: any) => Promise<string>;
};
