#!/bin/bash
# Roda como root no boot do container (custom-cont-init.d do linuxserver, depois de o abc ganhar o PUID).
# A imagem traz /run/user e /run/systemd/seats, entao o agent-desktop trata o container como um host com logind e, para
# teclado, ponteiro e o lock de interacao, exige /run/user/<uid> privado do usuario, ignorando o XDG_RUNTIME_DIR da sessao
# (/config/.XDG). Sem ele, todo clique, digitacao e tecla falha com "User runtime directory /run/user/1000 does not exist".
install -d -o abc -g abc -m 0700 "/run/user/$(id -u abc)"
