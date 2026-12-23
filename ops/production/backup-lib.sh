# O pacote do backup (ADR 0085): assinar, conferir e abrir, num lugar so. Quem carrega: backup.sh, backup-daily.sh, restore-open.sh
# e restore-check.sh. So precisa de bash, coreutils, openssl, tar e gzip: abre um pacote num servidor novo, antes de haver Docker.
#
# Encrypt-then-MAC. A chave da assinatura sai do CONTEUDO da primeira linha do arquivo da passphrase (a mesma linha que o
# `-pass file:` da cifra le) por PBKDF2-SHA512 com um sal proprio, gravado no .hmac: e outra chave que a da cifra, e testar um
# palpite de passphrase custa as mesmas iteracoes. Nem a passphrase nem a chave aparecem em argumento de processo: o openssl as
# le do arquivo, e o HMAC e montado com o `printf` do proprio bash (`openssl ... -macopt hexkey:` mostraria a chave no `ps`).

PASSPHRASE_FILE=${BACKUP_PASSPHRASE_FILE:-/opt/braid/private/backup-passphrase}
SIGNATURE_FORMAT=braid-hmac-v1
PBKDF2_ITERATIONS=200000

require_passphrase() {
  local line=""
  [[ -r "$PASSPHRASE_FILE" ]] || { echo "Arquivo de passphrase do backup ausente: $PASSPHRASE_FILE" >&2; return 1; }
  IFS= read -r line < "$PASSPHRASE_FILE" || true
  [[ -n "$line" ]] || { echo "Arquivo de passphrase do backup vazio: $PASSPHRASE_FILE" >&2; return 1; }
}

# Uso: mac_key <sal em hexadecimal>
mac_key() {
  local key
  key=$(openssl enc -aes-256-cbc -pbkdf2 -md sha512 -iter "$PBKDF2_ITERATIONS" -S "$1" -pass "file:$PASSPHRASE_FILE" -P | sed -n 's/^key=//p') || return 1
  [[ ${#key} -eq 64 ]] || { echo "Nao deu para derivar a chave da assinatura" >&2; return 1; }
  printf '%s' "$key"
}

# Uso: hmac_sha256 <chave de 32 bytes em hexadecimal> <arquivo>
hmac_sha256() {
  local key=$1 file=$2 inner="" outer="" i byte escaped
  for ((i = 0; i < 64; i++)); do
    byte=${key:i*2:2}
    [[ -n "$byte" ]] || byte=00
    printf -v escaped '\\x%02x' $((16#$byte ^ 0x36))
    inner+=$escaped
    printf -v escaped '\\x%02x' $((16#$byte ^ 0x5c))
    outer+=$escaped
  done
  { printf '%b' "$outer"; { printf '%b' "$inner"; cat -- "$file"; } | openssl dgst -sha256 -binary; } | openssl dgst -sha256 | awk '{print $NF}'
}

# Uso: sign_package <pacote cifrado> <arquivo da assinatura>
sign_package() {
  local salt key mac
  salt=$(openssl rand -hex 8) || return 1
  key=$(mac_key "$salt") || return 1
  mac=$(hmac_sha256 "$key" "$1") || return 1
  printf '%s %s %s\n' "$SIGNATURE_FORMAT" "$salt" "$mac" > "$2"
}

# Uso: verify_signature <pacote cifrado> <arquivo da assinatura>. Falha se o pacote ou a passphrase nao sao os da assinatura.
verify_signature() {
  local format="" salt="" mac="" key actual
  [[ -f "$1" && -f "$2" ]] || return 1
  read -r format salt mac < "$2" || true
  [[ "$format" == "$SIGNATURE_FORMAT" && "$salt" =~ ^[0-9a-f]{16}$ && "$mac" =~ ^[0-9a-f]{64}$ ]] || return 1
  key=$(mac_key "$salt") || return 1
  actual=$(hmac_sha256 "$key" "$1") || return 1
  [[ "$actual" == "$mac" ]]
}

# O .sha256 guarda o caminho onde o pacote nasceu: so o resumo e comparado, para valer tambem numa copia.
matches_checksum() {
  [[ -f "$1" && -f "$1.sha256" ]] || return 1
  [[ "$(sha256sum < "$1" | cut -d' ' -f1)" == "$(cut -d' ' -f1 "$1.sha256")" ]]
}

# Uso: open_package <pasta do pacote> <destino> [<aceita sem assinatura: sim|nao>]
# Confere o .sha256 e a assinatura ANTES de decifrar, numa copia so deste usuario (o que esta na pasta de origem, que pode ser
# um disco de fora, nao muda entre a conferencia e a decifragem), e so entao abre no destino.
open_package() {
  local dir=$1 destination=$2 unsigned=${3:-nao} stage rc=0
  require_passphrase || return 1
  [[ -f "$dir/bundle.tar.gz.enc" ]] || { echo "Nao ha bundle.tar.gz.enc em $dir" >&2; return 1; }
  stage=$(mktemp -d "$destination/.pacote.XXXXXX") || return 1
  open_staged "$dir" "$destination" "$unsigned" "$stage" || rc=$?
  rm -rf "$stage"
  return "$rc"
}

# Chamada depois de um `||`, onde o `set -e` nao vale: cada passo devolve o proprio erro.
open_staged() {
  local dir=$1 destination=$2 unsigned=$3 stage=$4 bundle="$4/bundle.tar.gz.enc"
  cp -- "$dir/bundle.tar.gz.enc" "$bundle" || return 1
  cp -- "$dir/bundle.tar.gz.enc.sha256" "$bundle.sha256" 2>/dev/null || { echo "Falta o bundle.tar.gz.enc.sha256 em $dir" >&2; return 1; }
  matches_checksum "$bundle" || { echo "O pacote nao confere com o .sha256" >&2; return 1; }
  if [[ -f "$dir/bundle.tar.gz.enc.hmac" ]]; then
    verify_signature "$bundle" "$dir/bundle.tar.gz.enc.hmac" \
      || { echo "O pacote nao passou na autenticacao (HMAC) antes de decifrar: o arquivo foi alterado ou a passphrase nao confere" >&2; return 1; }
  elif [[ "$unsigned" == sim ]]; then
    echo "AVISO: pacote sem assinatura (copia antiga): nada garante que ninguem o trocou." >&2
  else
    echo "Pacote sem assinatura (bundle.tar.gz.enc.hmac): recusado antes de decifrar. So para uma copia feita antes da assinatura existir, use --copia-sem-assinatura." >&2
    return 1
  fi
  openssl enc -d -aes-256-cbc -pbkdf2 -iter "$PBKDF2_ITERATIONS" -pass "file:$PASSPHRASE_FILE" -in "$bundle" \
    | tar -xzf - -C "$destination" || { echo "Nao consegui abrir o pacote: confira a passphrase" >&2; return 1; }
}
