/**
 * O gesto de deslizar numa tarefa de pessoa (web `taskSwipe`, spec "Deslizar com paradas"): para cada status, na lista de
 * Tarefas e na Agenda, o que a primeira e a segunda parada da direita e a esquerda fazem, o nome da parada e se a linha fica
 * onde está depois da ação. O `TaskSwipeTargetsTest` confere o Kotlin contra isto.
 */
import { taskSwipe, type TaskSwipeAction } from "../../../apps/web/src/lib/tasks/task-swipe";

const STATUSES = [undefined, "todo", "reserved", "done", "cancel"] as const;
const CONTEXTS = ["list", "agenda"] as const;

const stop = (action: TaskSwipeAction | null) => (action ? { status: action.status, label: action.label, returns: action.returns === true } : null);

export function taskSwipeFixtures(): Record<string, unknown> {
  return {
    "task-swipe-cases": STATUSES.flatMap((status) =>
      CONTEXTS.map((context) => {
        const swipe = taskSwipe({ status }, context);
        return { status: status ?? null, context, right: stop(swipe.toRight), rightSecond: stop(swipe.toRightSecond), left: stop(swipe.toLeft) };
      }),
    ),
  };
}
