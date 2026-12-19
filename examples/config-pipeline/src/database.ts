export interface DatabasePool {
  end(): Promise<void>;
}

/** Connection boundary stub used by the walkthrough. */
export async function connectDatabase(url: string, poolSize: number): Promise<DatabasePool> {
  void url;
  void poolSize;
  return { end: async () => Promise.resolve() };
}
