/**
 * Не даёт частым вызовам накопиться: первый выполняет сразу, а пришедшие, пока он идёт и
 * ещё `pause` миллисекунд, заменяет одним в конце. О своих сбоях `task` сообщает сам.
 */
export function coalesce(
  task: () => unknown,
  pause: number,
  onStop: (cleanup: () => void) => void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isBusy = false;
  let isRunning = false;
  let hasMore = false;
  let isStopped = false;
  onStop(() => {
    isStopped = true;
    clearTimeout(timer);
  });

  function finish(): void {
    if (isRunning || timer !== undefined) return;
    isBusy = false;
    if (hasMore) run();
  }

  function run(): void {
    if (isStopped) return;
    if (isBusy) {
      hasMore = true;
      return;
    }
    isBusy = true;
    hasMore = false;
    isRunning = true;
    timer = setTimeout(() => {
      timer = undefined;
      finish();
    }, pause);
    const settle = () => {
      isRunning = false;
      finish();
    };
    Promise.resolve(task()).then(settle, settle);
  }
  return run;
}
