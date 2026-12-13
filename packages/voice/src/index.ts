/**
 * A frase falada vira um comando estruturado, sem banco e sem dominio: a chamada estruturada ao modelo chega por uma
 * porta, injetada pelo worker, e o resultado vira uma atualizacao `voice.parsed` da execucao do tipo `voice` no
 * `agents.db`, escrita por quem o chama (#352).
 */
export const VOICE_PACKAGE = "@repo/voice";

export type { StructuredCompletion, StructuredRequest, StructuredResponse } from "./port";
export {
  parseSpokenCommand,
  type SpokenCommandOptions,
} from "./parse-spoken-command";
export {
  rawSpokenCommandSchema,
  resolvedScheduleSchema,
  SPOKEN_COMMAND_TOOL,
  spokenWindowSchema,
  voiceCommandSchema,
  voiceTaskInputSchema,
  type RawSpokenCommand,
  type VoiceCommand,
  type VoiceTaskInput,
} from "./command";
export { toRunUpdate, type VoiceRunUpdate } from "./run-update";
export {
  buildFoodPrompt,
  FOOD_ITEMS_TOOL,
  foodItemsSchema,
  parseFoodDescription,
  parsedFoodItemSchema,
  toFoodRecipe,
  type FoodRecipe,
  type ParsedFood,
  type ParsedFoodItem,
} from "./food";
export { buildSpokenCommandPrompt } from "./prompt";
export {
  MAX_SCHEDULE_MINUTES,
  resolveTaskSchedule,
  type ParsedTaskSchedule,
  type ResolvedTaskSchedule,
} from "./schedule";
