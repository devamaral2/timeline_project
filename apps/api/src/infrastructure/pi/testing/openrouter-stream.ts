/**
 * O que o OpenRouter devolve a uma chamada em stream (`POST /api/v1/chat/completions` com `stream: true`), que e como o
 * pi conversa com ele: chunks SSE de `chat.completion.chunk` e o `[DONE]` no fim. Os testes do gateway estruturado
 * entregam isto no lugar da rede.
 */
export function openRouterStream(content: string, extra: { reasoning?: string; usage?: { prompt: number; completion: number } } = {}): Response {
  const chunk = (delta: Record<string, unknown>, finish: string | null = null, usage?: unknown) =>
    `data: ${JSON.stringify({
      id: "gen-1", object: "chat.completion.chunk", created: 1, model: "m",
      choices: [{ index: 0, delta, finish_reason: finish }],
      ...(usage ? { usage } : {}),
    })}\n\n`;
  const usage = extra.usage
    ? { prompt_tokens: extra.usage.prompt, completion_tokens: extra.usage.completion, total_tokens: extra.usage.prompt + extra.usage.completion }
    : undefined;
  const body = [
    chunk({ role: "assistant", content: "" }),
    ...(extra.reasoning ? [chunk({ reasoning: extra.reasoning })] : []),
    // O texto em dois pedacos: a juncao e do pi.
    chunk({ content: content.slice(0, Math.ceil(content.length / 2)) }),
    chunk({ content: content.slice(Math.ceil(content.length / 2)) }),
    chunk({}, "stop", usage),
    "data: [DONE]\n\n",
  ].join("");
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

/** Uma resposta de erro do provedor, com o status dado. */
export function openRouterError(status: number): Response {
  return new Response(JSON.stringify({ error: { message: "falha simulada", code: status } }), {
    status, headers: { "Content-Type": "application/json" },
  });
}
