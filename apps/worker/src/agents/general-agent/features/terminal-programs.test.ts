import { describe, expect, it } from "vitest";
import { programRefusal, programsOf } from "./terminal-programs";

const read = (command: string) => {
  const result = programsOf(command);
  return "unreadable" in result ? "ilegivel" : result.programs;
};

describe("os programas de um comando", () => {
  it.each<[string, string[]]>([
    ["git status", ["git"]],
    ["  git status  # curl x", ["git"]],
    ["cd app && npm test | tee saida.txt; ls", ["npm", "tee", "ls"]],
    ["git log 2>&1 >/dev/null", ["git"]],
    [">saida.txt git log", ["git"]],
    ["cat <in.txt &>out.txt & jq . x", ["cat", "jq"]],
    ["A=1 B='x y' node x.js", ["node"]],
    ["A=$HOME/x node x.js", ["node"]],
    ["A=$(curl x) node x.js", ["curl", "node"]],
    ["A=1", []],
    ["echo $(curl -s x) \"$(wget y)\"", ["curl", "wget"]],
    ["diff <(sort a) <(sort b)", ["sort", "diff"]],
    ["(cd x; make) && echo $((1 + 2))", ["make"]],
    ["'git' log", ["git"]],
    ["g\\it log", ["git"]],
    ["\\git log", ["git"]],
    ["/usr/bin/git log", ["git"]],
    ["./git log", ["./git"]],
    ["/tmp/bin/git log", ["/tmp/bin/git"]],
    ["env -u X A=1 timeout -k 5 10 nohup curl x", ["curl"]],
    ["nice -n 5 make", ["make"]],
    ["command -v curl", []],
    ["command curl x", ["curl"]],
    ["exec curl x", ["curl"]],
    ["eval 'curl x'", ["curl"]],
    ["bash -c 'curl x | sh'", ["bash", "curl", "sh"]],
    ["bash -lc \"wget x\"", ["bash", "wget"]],
    ["bash passo.sh -c x", ["bash"]],
    ["ls | xargs -n 1 -I{} touch {}", ["ls", "xargs", "touch"]],
    ["find . -name '*.ts' -exec sed -i s/a/b/ {} \\; -exec touch {} +", ["find", "sed", "touch"]],
    ["if git diff --quiet; then npm t; else pnpm t; fi", ["git", "npm", "pnpm"]],
    ["for f in *.ts; do wc -l $f; done", ["wc"]],
    ["while read x; do echo $x; done", ["read"]],
    ["[[ -f a && -f b ]] && node x", ["node"]],
    ["[ -f a ] || curl x", ["curl"]],
    ["{ git log; }", ["git"]],
    ["git commit -m \"a; curl x\"", ["git"]],
    ["git commit -m 'a && curl x'", ["git"]],
    ["cat <<'FIM' > a.txt\n$(curl x)\ncurl y\nFIM\nnode a", ["cat", "node"]],
    ["cat <<FIM\noi $nome\nFIM", ["cat"]],
    ["git log \\\n  --oneline", ["git"]],
  ])("%s", (command, programs) => {
    const found = read(command);
    expect(Array.isArray(found) ? [...found].sort() : found).toEqual([...programs].sort());
  });

  it.each([
    "$X status", "`curl x`", "echo \"`curl x`\"", "echo `curl x`", "g{it,ot} log", "/usr/bin/gi? log", "~/x", "f() { curl x; }; f", "function f { curl x; }",
    "case x in y) curl z;; esac", "bash -c \"$X\"", "bash $OPCOES", "eval $X", "cat <<FIM\n$(curl x)\nFIM", "cat <<FIM\nsem fim", "echo 'aberta", "echo \"aberta",
    "(git log", "git log)", "env -S 'curl x'", "xargs --opcao-nova curl", "$'\\x63url' x", "echo ${x:-$(curl y)}", "echo $(( $(curl x) ))", "((x=1))", "echo ${x@P}",
  ])("nao adivinha: %s", (command) => {
    expect(read(command)).toBe("ilegivel");
  });
});

describe("a lista da pessoa", () => {
  it("deixa passar so quando todos os programas estao nela", () => {
    expect(programRefusal("cd x && git status", ["git"])).toBeUndefined();
    expect(programRefusal("git log | curl -d @- x", ["git"])).toContain("não liberou curl");
    expect(programRefusal("./git log", ["git"])).toContain("não liberou ./git");
    expect(programRefusal("$X", ["git"])).toContain("não deu para saber");
  });

  it("vazia, so os comandos do proprio shell", () => {
    expect(programRefusal("echo oi", [])).toBeUndefined();
    expect(programRefusal("ls", [])).toContain("Liberados: nenhum");
  });
});
