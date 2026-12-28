"use client";

import type { ProviderDto } from "@repo/contracts/providers";
import { Check, ChevronDown, Copy, KeyRound, Monitor, Plug, TriangleAlert, UserRound } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { BrandMark, providerMark } from "@/components/marks/brand-mark";
import { type LocalWay, wayText } from "@/lib/machines/machines";
import { MACHINE_TEXTS } from "@/lib/machines/texts";
import { customApiAddress, type CustomApiDraft, customApiSummary } from "@/lib/providers/custom";
import { CUSTOM_API_TEXTS } from "@/lib/providers/custom-texts";
import { type BadgeIcon, type KeyWay, rowBadges, type Service, wayStatus } from "@/lib/providers/services";
import { PROVIDERS_TEXTS as TEXTS } from "@/lib/providers/texts";
import { CustomApiForm } from "./custom-api-form";
import { KeyForm } from "./key-form";
import styles from "./providers-screen.module.css";

const BADGE_ICONS: Record<BadgeIcon, typeof Check> = { alert: TriangleAlert, key: KeyRound, account: UserRound, computer: Monitor };

export interface ServiceRowProps {
  service: Service;
  /** O programa local deste serviço em cada computador da pessoa que o conhece. */
  localWays: readonly LocalWay[];
  /** O relógio do "visto há". */
  now: Date;
  open: boolean;
  /** O Claude Code do computador que roda o app está ligado (só na linha da Anthropic). */
  onHost: boolean;
  /** O provedor da última chave enviada, enquanto ela confere. */
  sent: string | null;
  /** Sem o vault não há como salvar. */
  canSave: boolean;
  onToggle: () => void;
  onSave: (provider: ProviderDto, value: string) => Promise<string | undefined>;
  onRemove: (provider: ProviderDto, way: KeyWay) => void;
  /** Só numa API personalizada (ADR 0098). */
  api?: CustomApiActions | undefined;
}

export interface CustomApiActions {
  editing: boolean;
  /** Por que a chave enviada junto com o cadastro não foi salva. */
  keyNotice?: string | undefined;
  onEdit: (editing: boolean) => void;
  onSave: (draft: CustomApiDraft) => Promise<string | undefined>;
  onRemove: () => void;
}

export function ServiceRow(props: ServiceRowProps) {
  const { service, open, onToggle } = props;
  const id = useId();
  const item = useRef<HTMLLIElement>(null);

  // A linha que abre perto do pé sobe para não ficar atrás da busca.
  useEffect(() => {
    if (!open) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    item.current?.scrollIntoView?.({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [open]);

  return (
    <li ref={item} className={styles.service}>
      <button
        type="button"
        className={styles.serviceHead}
        data-service={service.id}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={onToggle}
      >
        <span className={styles.plate} data-connected={service.connected || undefined}>
          <svg className={styles.frame} viewBox="0 0 40 40" aria-hidden>
            <rect x=".5" y=".5" width="39" height="39" rx="9.5" />
          </svg>
          <BrandMark mark={providerMark(service.local && !service.api ? "claude_code" : service.id)} size={22} />
        </span>
        <span className={styles.serviceTexts}>
          <span className={styles.name}>{service.name}</span>
          <span className={styles.badges}>
            {rowBadges(service).map((badge) => {
              const Icon = badge.icon ? BADGE_ICONS[badge.icon] : null;
              return (
                <span key={badge.text} className={styles.badge} data-alert={badge.alert || undefined}>
                  {Icon ? <Icon aria-hidden /> : null}
                  {badge.mono ? <span className={styles.srOnly}>Chave que termina em </span> : null}
                  <span className={badge.mono ? styles.mono : undefined}>{badge.text}</span>
                </span>
              );
            })}
          </span>
        </span>
        <ChevronDown className={styles.chevron} aria-hidden />
      </button>
      {open ? (
        <ul id={id} className={styles.ways}>
          {props.onHost ? (
            <li className={styles.way} data-local-way="host">
              <WayLine icon={<Monitor aria-hidden />} title={MACHINE_TEXTS.programWay.claude} status={MACHINE_TEXTS.wayHost}>
                <span className={styles.ready}><Check aria-hidden />{MACHINE_TEXTS.ready}</span>
              </WayLine>
            </li>
          ) : null}
          {props.localWays.map((way) => <LocalWayItem key={way.machineId} way={way} now={props.now} />)}
          {service.plan ? <KeyWayItem {...props} way="plan" provider={service.plan} /> : null}
          {service.api ? <KeyWayItem {...props} way="key" provider={service.api} /> : null}
          {service.api?.custom && props.api ? <CustomApiItem provider={service.api} canSaveKey={props.canSave} {...props.api} /> : null}
        </ul>
      ) : null}
    </li>
  );
}

/** O cadastro de uma API personalizada: o endereço, o formato e os modelos, com "Editar" e "Remover API". */
function CustomApiItem({ provider, canSaveKey, editing, onEdit, onSave, onRemove }: CustomApiActions & { provider: ProviderDto; canSaveKey: boolean }) {
  if (!provider.custom) return null;
  return (
    <li className={styles.way}>
      {editing ? <CustomApiForm provider={provider} canSaveKey={canSaveKey} onSubmit={onSave} onCancel={() => onEdit(false)} /> : (
        <WayLine icon={<Plug aria-hidden />} title={customApiAddress(provider.custom)} status={customApiSummary(provider.custom)}>
          <button type="button" className={styles.ghost} data-edit-api={provider.id} aria-label={CUSTOM_API_TEXTS.editLabel(provider.name)} onClick={() => onEdit(true)}>
            {CUSTOM_API_TEXTS.edit}
          </button>
          <button type="button" className={styles.ghost} data-remove-api={provider.id} aria-label={CUSTOM_API_TEXTS.removeLabel(provider.name)} onClick={onRemove}>
            {CUSTOM_API_TEXTS.remove}
          </button>
        </WayLine>
      )}
    </li>
  );
}

/** O programa local de um computador: pronto, sem conta (com o comando oficial de entrar), não instalado ou com o computador desligado. */
function LocalWayItem({ way, now }: { way: LocalWay; now: Date }) {
  return (
    <li className={styles.way} data-local-way={way.state}>
      <WayLine icon={<Monitor aria-hidden />} title={MACHINE_TEXTS.programWay[way.program]} status={wayText(way, now)}>
        {way.state === "ready" ? <span className={styles.ready}><Check aria-hidden />{MACHINE_TEXTS.ready}</span> : null}
      </WayLine>
      {way.command ? <CommandBox command={way.command} /> : null}
    </li>
  );
}

/** O comando para a pessoa rodar no terminal, com o botão de copiar. */
function CommandBox({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={styles.command}>
      <code className={styles.commandText}>{command}</code>
      <button
        type="button"
        className={styles.copy}
        aria-label={MACHINE_TEXTS.copyLabel(command)}
        onClick={() => {
          void navigator.clipboard?.writeText(command).then(() => setCopied(true), () => undefined);
        }}
      >
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        <span className={styles.srOnly} role="status">{copied ? MACHINE_TEXTS.copied : ""}</span>
      </button>
    </div>
  );
}

function WayLine({ icon, title, status, alert = false, children }: {
  icon: ReactNode; title: string; status: string; alert?: boolean; children: ReactNode;
}) {
  return (
    <div className={styles.wayLine}>
      <span className={styles.wayIcon}>{icon}</span>
      <span className={styles.wayTexts}>
        <span className={styles.wayTitle}>{title}</span>
        <span className={styles.wayStatus} data-alert={alert || undefined}>{status}</span>
      </span>
      <span className={styles.wayActions}>{children}</span>
    </div>
  );
}

function KeyWayItem({ service, way, provider, sent, canSave, onSave, onRemove, api }: ServiceRowProps & {
  way: KeyWay;
  provider: ProviderDto;
}) {
  const hasKey = Boolean(provider.current || provider.candidate);
  const of = way === "plan" ? TEXTS.planActionOf : service.of;
  const status = wayStatus(way, provider, service.tool);
  const Icon = way === "plan" ? UserRound : KeyRound;
  return (
    <li className={styles.way}>
      <WayLine icon={<Icon aria-hidden />} title={way === "plan" ? TEXTS.planWay : TEXTS.keyWay} status={status.text} alert={status.alert}>
        {hasKey ? (
          <button type="button" className={styles.ghost} data-remove={provider.id} aria-label={TEXTS.removeLabel(of)} onClick={() => onRemove(provider, way)}>
            {TEXTS.remove}
          </button>
        ) : null}
      </WayLine>
      <KeyForm
        service={service}
        way={way}
        provider={provider}
        sent={sent === provider.id}
        canSave={canSave}
        notice={api?.keyNotice}
        onSave={(value) => onSave(provider, value)}
      />
    </li>
  );
}
