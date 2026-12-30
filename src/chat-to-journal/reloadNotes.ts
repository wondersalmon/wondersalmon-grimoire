/**
 * Просит VTTG заново прислать записи журнала. И в 1.0.225 после правки скрытой
 * записи игрока стол убирает её из списка у самого автора до перезагрузки
 * страницы. В API модулей такого запроса нет, поэтому берём стор приложения.
 */
export function reloadNotes(): void {
  try {
    const useJournalStore = globalThis.__VTTHost?.['@/stores/journalStore']?.useJournalStore;
    if (typeof useJournalStore === 'function') useJournalStore().requestNotes?.();
  } catch {
    // Стор не обещан модулям. Без него следующее сообщение попадёт в новую запись.
  }
}
