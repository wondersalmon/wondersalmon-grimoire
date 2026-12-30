import { reportFailure } from '../shared/report';
import type { CarryOutcome, ModuleApi } from '../shared/vttg';

/** Превращает отказ VTTG в ошибку с его же объяснением. */
export async function confirmCarry(answer: Promise<CarryOutcome>): Promise<void> {
  const { ok, reason } = await answer;
  if (!ok) throw new Error(reason ?? 'Сервер отказал');
}

/** Сообщает, скольким отказали, и причину первого отказа. */
export function reportRefusals(
  api: ModuleApi,
  title: string,
  results: ReadonlyArray<PromiseSettledResult<unknown>>,
): void {
  const failures = results.filter((it) => it.status === 'rejected');
  if (failures.length === 0) return;
  reportFailure(api, `${title}: ${failures.length} из ${results.length}`, failures[0]!.reason);
}
