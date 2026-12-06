export type Hit = { title: string; link: string; snippet?: string };

export type Backend = {
  name: string;
  search: (query: string, n: number) => Promise<Hit[]>;
};
