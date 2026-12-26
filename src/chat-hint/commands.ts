import type { ModuleApi } from '../shared/vttg';
import { addHint, type Syntax } from './hint';

type Command = Parameters<ModuleApi['chat']['registerCommand']>[0];

/**
 * Регистрирует команду чата и подсказку к ней. Другое имя, занятое чужим модулем, VTTG
 * отвергает вместе со всей командой, поэтому имена добавляем по одному: основное должно
 * работать всегда.
 */
export function addCommand(
  api: ModuleApi,
  onStop: (cleanup: () => void) => void,
  { aliases = [], syntax, ...command }: Command & { syntax: Syntax },
): void {
  api.chat.registerCommand(command);
  onStop(() => api.chat.unregisterCommand(command.name));

  const accepted: string[] = [];
  for (const alias of aliases) {
    try {
      // Повторная регистрация той же команды заменяет прежнюю.
      api.chat.registerCommand({ ...command, aliases: [...accepted, alias] });
      accepted.push(alias);
    } catch {
      console.info(`[${api.moduleId}] Имя команды /${alias} занято, работает /${command.name}`);
    }
  }
  onStop(addHint([command.name, ...accepted], syntax));
}
