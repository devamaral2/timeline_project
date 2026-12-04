#!/usr/bin/env bash
# Argumentos do `git worktree add` com o ponto de partida padrao (origin/main). Separado do setup.sh para ser testado.
#
# Uso: worktree_add_args <caminho> [argumentos do git worktree add...]
# Preenche WORKTREE_ADD_ARGS (os argumentos a passar ao git, depois do caminho) e WORKTREE_ADD_FETCH (1 quando o
# ponto de partida foi acrescentado e vale buscar a origin/main antes).
#
# Toda worktree nova parte da origin/main, nunca do HEAD de quem chamou. O padrao vale quando os argumentos criam uma
# branch (-b/-B, ou a implicita: sem -b, sem --detach e sem uma branch com o nome da pasta) ou destacam o HEAD
# (--detach/-d) e nao trazem ponto de partida. Um ponto de partida explicito (inclusive `-`, a checkout anterior) ou uma
# branch ja existente, sem -b, vence. `--no-track` so entra quando ha branch nova: o git recusa com --detach.
worktree_add_args() {
  local path="$1"
  shift
  local creates_branch=0 detach=0 has_start_point=0 skip_next=0 arg
  for arg in "$@"; do
    if [ "$skip_next" -eq 1 ]; then skip_next=0; continue; fi
    case "$arg" in
      -b | -B) creates_branch=1; skip_next=1 ;;
      -b?* | -B?*) creates_branch=1 ;; # operando colado (-Bnome): nao consome o proximo argumento
      -d | --detach) detach=1 ;;
      --reason) skip_next=1 ;; # o operando de --lock --reason nao e um commit
      -) has_start_point=1 ;;
      --*) ;;
      -?*d*) detach=1 ;; # opcoes curtas agrupadas (-fd)
      -*) ;;
      *) has_start_point=1 ;;
    esac
  done

  WORKTREE_ADD_FETCH=0
  WORKTREE_ADD_ARGS=("$@")
  [ "$has_start_point" -eq 0 ] || return 0

  local implicit_branch=""
  if [ "$creates_branch" -eq 0 ] && [ "$detach" -eq 0 ]; then
    local base
    base="$(basename "$path")"
    git show-ref --verify --quiet "refs/heads/$base" || implicit_branch="$base"
  fi
  if [ "$creates_branch" -eq 0 ] && [ "$detach" -eq 0 ] && [ -z "$implicit_branch" ]; then return 0; fi

  local before=()
  if [ -n "$implicit_branch" ]; then before+=(-b "$implicit_branch" --no-track); fi
  if [ "$creates_branch" -eq 1 ]; then before+=(--no-track); fi
  WORKTREE_ADD_ARGS=("${before[@]}" "$@" origin/main)
  WORKTREE_ADD_FETCH=1
}
