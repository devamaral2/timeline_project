# Onde a bateria compila e testa o apps/desktop na maquina que nao tem CMake e Qt 6 (scripts/gate/desktop.sh): o Ubuntu
# 24.04, base do Linux Mint 22, o sistema mais antigo que o app aceita. Os pacotes sao os do bin/setup-mint.
FROM ubuntu:24.04
COPY setup-mint /tmp/setup-mint
RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends sudo ca-certificates ccache python3 \
  && DEBIAN_FRONTEND=noninteractive bash /tmp/setup-mint \
  && rm -rf /var/lib/apt/lists/* /tmp/setup-mint
