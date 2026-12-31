# Fixada por digest (indice multi-arquitetura). Para atualizar: docker buildx imagetools inspect mcr.microsoft.com/playwright:v1.51.1-noble
FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199

WORKDIR /runner
COPY runner.mjs .
ENTRYPOINT ["node", "/runner/runner.mjs"]
