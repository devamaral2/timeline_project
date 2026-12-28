import {
  DEPLOY_LOG_BODY_LIMIT_BYTES,
  DEPLOY_REPORT_BODY_LIMIT_BYTES,
  LOCAL_CHAT_REPORT_BODY_LIMIT_BYTES,
  TRANSCRIPTION_DELIVERY_BODY_LIMIT_BYTES,
} from "@repo/contracts/device-key";

import { MACHINE_REPORT_BODY_LIMIT_BYTES } from "@repo/contracts";

/** Security durations and limits are deliberately not deployment knobs. */
export const SECURITY_POLICY = {
  accessTokenTtlSeconds: 900,
  /**
   * O token por execucao (ADR 0061): curto, e sempre menor que `signingKeyRetireDelaySeconds`, o tempo em que uma chave
   * aposentada continua publicada. O worker o renova antes do fim.
   */
  runTokenTtlSeconds: 600,
  /**
   * Por quanto tempo o auth guarda a recusa do token de uma execucao (ADR 0087): muito mais que a validade do token, para o
   * worker que ainda nao viu o cancelamento nao ganhar um token que entre.
   */
  runRevocationRetentionSeconds: 24 * 60 * 60,
  refreshTokenTtlSeconds: 30 * 24 * 60 * 60,
  inviteTtlSeconds: 7 * 24 * 60 * 60,
  /** O codigo que liga o programa dos modelos a conta (ADR 0100): o tempo de a pessoa colar o comando no terminal. */
  machinePairingTtlSeconds: 15 * 60,
  clockToleranceSeconds: 30,
  signingKeyRetireDelaySeconds: 930,
  maxRequestBodyBytes: 32 * 1024,
  /**
   * Quanto o auth espera o pedido chegar inteiro, cabecalhos e corpo; passado, 408 e a conexao fecha. So vale para o que o
   * cliente manda: a resposta (o stream SSE) e o WebSocket da tela nao tem prazo. A folga e a da entrega de uma transcricao
   * de 4 MiB por uma conexao de casa.
   */
  requestReceiveTimeoutMs: 120_000,
  /**
   * A unica rota com corpo maior: `POST /api/tasks/daily-reading` recebe o
   * markdown de uma pagina inteira. O teto e o mesmo da API (apps/api).
   */
  largeBodyPaths: ["/api/tasks/daily-reading"],
  maxLargeRequestBodyBytes: 1024 * 1024,
  /**
   * A entrega do servico local de transcricao
   * (`POST /api/transcription-worker/deliver`) leva a transcricao de um video de
   * horas. O teto e o mesmo da API (apps/api).
   */
  deliveryBodyPaths: ["/api/transcription-worker/deliver"],
  maxDeliveryBodyBytes: TRANSCRIPTION_DELIVERY_BODY_LIMIT_BYTES,
  /**
   * O relato de deploy do pipeline local (`/api/deploy-report/*`): o instantaneo da execucao e pequeno, mas tem teto
   * proprio, separado do das demais rotas de dispositivo (ADR 0031).
   */
  maxDeployReportBodyBytes: DEPLOY_REPORT_BODY_LIMIT_BYTES,
  /**
   * O pedaco de log da etapa (`PUT /api/deploy-report/runs/:runId/steps/:stepId/log`): o log tem bytes ESC, que viram 6
   * bytes em JSON, entao o corpo chega a seis vezes o texto e tem teto proprio, acima do do instantaneo.
   */
  maxDeployLogBodyBytes: DEPLOY_LOG_BODY_LIMIT_BYTES,
  /**
   * O relato do chat local do desktop (`PUT /api/requests/local/:sessionId`, ADR 0032): leva ate oito turnos com mensagem,
   * resposta e rastro, entao tem teto proprio acima do das demais rotas de sessao; as outras de `/api/requests` seguem
   * em `maxRequestBodyBytes`.
   */
  maxLocalChatReportBodyBytes: LOCAL_CHAT_REPORT_BODY_LIMIT_BYTES,
  /** O relato do computador da pessoa: leva ate `MAX_MACHINE_MODELS` modelos (ADR 0100). */
  maxMachineReportBodyBytes: MACHINE_REPORT_BODY_LIMIT_BYTES,
  /**
   * Senhas erradas de um mesmo e-mail somando todos os enderecos (ADR 0083). O limite curto e o do par e-mail e endereco
   * (`AUTH_PASSWORD_EMAIL_LIMIT`); este pega o ataque espalhado. Passado dele, so tenta quem ainda nao errou dali.
   */
  passwordEmailAnyAddressLimit: { attempts: 50, windowSeconds: 15 * 60 },
  /**
   * Token de renovacao, de convite ou de link da agenda recusado, por endereco (ADR 0083). So a falha conta, como na chave
   * de acesso: um token valido nunca e barrado pelas tentativas de outra pessoa.
   */
  refusedTokenLimit: { attempts: 30, windowSeconds: 15 * 60 },
  /** Vezes que o mesmo convite valido tenta aceitar: cada uma confere a senha na lista de vazadas e a deriva (ADR 0083). */
  inviteAcceptLimit: { attempts: 30, windowSeconds: 15 * 60 },
  /** Chaves de acesso (ADR 0060) que uma pessoa cria por hora. */
  accessKeyCreationLimit: { attempts: 10, windowSeconds: 60 * 60 },
  /**
   * Pedidos com chave de acesso ruim (desconhecida, revogada, vencida ou de conta parada), por origem. So a falha conta: uma
   * chave valida nunca e barrada pelas tentativas de outra pessoa, mesmo com todos atras do mesmo endereco.
   */
  accessKeyFailedAttemptLimit: { attempts: 30, windowSeconds: 15 * 60 },
} as const;
