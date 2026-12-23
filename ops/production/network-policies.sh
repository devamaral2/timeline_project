#!/usr/bin/env bash
# Escreve na saida as NetworkPolicy do namespace `braid` (network-policies.template.yaml, ADR 0086) com os enderecos deste
# cluster. O deploy-release.sh e o restore-data.sh carregam este arquivo (`source`) e usam as funcoes; a mao:
#   bash ops/production/network-policies.sh | kubectl apply -f -

# Os IPv4 dos nos, no formato de uma lista `except` ("a.b.c.d/32, "). O endereco de um no pode ser publico, e por ele se chega a
# API do Kubernetes, ao kubelet e ao Traefik: fica fora de toda saida para a internet.
node_addresses() {
  kubectl get nodes \
    -o jsonpath='{.items[*].status.addresses[?(@.type=="InternalIP")].address} {.items[*].status.addresses[?(@.type=="ExternalIP")].address}' 2>/dev/null \
    | tr ' ' '\n' | grep -E '^([0-9]{1,3}\.){3}[0-9]{1,3}$' | sort -u | sed 's|$|/32, |' | tr -d '\n' || true
}

# Um campo do EndpointSlice do Service `kubernetes`, um valor por linha: o endereco de verdade da API do Kubernetes. A regra de
# rede e conferida depois da traducao do ClusterIP, entao e ele que ela tem de liberar.
api_server_field() {
  kubectl -n default get endpointslices -l kubernetes.io/service-name=kubernetes -o jsonpath="$1" 2>/dev/null | tr ' ' '\n' | grep -E "$2" | sort -u || true
}

# Uso: render_network_policies; o manifesto sai na saida, ou nada e um erro na saida de erro.
render_network_policies() {
  local template nodes servers port
  template="$(dirname "${BASH_SOURCE[0]}")/network-policies.template.yaml"
  nodes=$(node_addresses)
  if [[ -z "$nodes" ]]; then
    echo "Nao deu para ler nenhum IPv4 dos nos do cluster: sem ele a saida para a internet liberaria o proprio no (confira o kubectl get nodes)." >&2
    return 1
  fi
  servers=$(api_server_field '{.items[*].endpoints[*].addresses[*]}' '^([0-9]{1,3}\.){3}[0-9]{1,3}$')
  port=$(api_server_field '{.items[*].ports[*].port}' '^[0-9]+$' | head -1)
  if [[ -z "$servers" || -z "$port" ]]; then
    echo "Nao deu para ler o endereco da API do Kubernetes: sem ele o auth e o controlador dos computadores ficariam sem ela (confira o kubectl -n default get endpointslices)." >&2
    return 1
  fi
  awk -v servers="$(tr '\n' ' ' <<<"$servers")" '
    /cidr: REPLACE_API_SERVER/ {
      indent = $0; sub(/-.*/, "", indent)
      count = split(servers, address, " ")
      for (i = 1; i <= count; i++) print indent "- ipBlock: {cidr: " address[i] "/32}"
      next
    }
    { print }
  ' "$template" | sed -e "s|except: \[|except: [$nodes|" -e "s|port: 6443}|port: $port}|"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  set -euo pipefail
  render_network_policies
fi
