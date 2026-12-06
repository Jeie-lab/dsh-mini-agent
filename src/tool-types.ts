export type Tool = {
  name: string;
  description: string;
  parameters: any;
  run: (args: any) => Promise<string>;
};
