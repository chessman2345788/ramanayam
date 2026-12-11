export const cache = {
  get: async (_key: string): Promise<string | null> => null,
  set: async (_key: string, _value: string, _expirySeconds?: number): Promise<void> => {},
  del: async (_key: string): Promise<void> => {},
};
