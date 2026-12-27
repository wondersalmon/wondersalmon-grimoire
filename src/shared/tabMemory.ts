/** Память вкладки. Браузер может её запретить: тогда после перезагрузки всё забудется. */
export const tabMemory = {
  load(key: string): string | null {
    try {
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  save(key: string, value: string): void {
    try {
      sessionStorage.setItem(key, value);
    } catch {
      // Память недоступна.
    }
  },
  forget(key: string): void {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Память недоступна.
    }
  },
};
