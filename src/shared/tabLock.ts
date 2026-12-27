/** Дольше соседнюю вкладку не ждём: она могла зависнуть. */
const PATIENCE = 10_000;

/**
 * Выполняет действие, пока его не делает другая вкладка этого браузера. Замок даёт только
 * защищённая страница (https или свой компьютер), без него действие идёт сразу.
 */
export async function withTabLock<Result>(
  name: string,
  task: () => Promise<Result>,
): Promise<Result> {
  // На обычном http браузер замков не даёт, хотя типы их обещают.
  const locks = navigator.locks as LockManager | undefined;
  if (!locks) return task();

  const waiting = new AbortController();
  const timer = setTimeout(() => waiting.abort(), PATIENCE);
  let isStarted = false;
  try {
    return (await locks.request(name, { signal: waiting.signal }, () => {
      isStarted = true;
      clearTimeout(timer);
      return task();
    })) as Result;
  } catch (error) {
    if (isStarted) throw error;
    return task();
  } finally {
    clearTimeout(timer);
  }
}
