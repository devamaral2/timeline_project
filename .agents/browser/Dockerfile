# Fixada por digest (indice multi-arquitetura). Para atualizar: docker buildx imagetools inspect mcr.microsoft.com/playwright:v1.51.1-noble
FROM mcr.microsoft.com/playwright:v1.51.1-noble@sha256:146d046a8d79a1b3a87596c4457b0b1c47f811bf4fc2cc1b99e873ae7f1cbbbd

WORKDIR /runner
COPY runner.mjs .
ENTRYPOINT ["node", "/runner/runner.mjs"]
