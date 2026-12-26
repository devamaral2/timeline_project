/**
 * Os argumentos do Chromium que fecham as saidas dele por fora do filtro, nos dois jeitos de abrir o navegador (o `@playwright/mcp` e
 * a tela). O WebRTC manda UDP direto ao endereco (um STUN no loopback chega sem passar pelo proxy), e o QUIC e UDP.
 */
export const UDP_GUARD_FLAGS: readonly string[] = ["--webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-quic"];

/** Tudo pelo proxy que filtra (`@repo/runtime/filter-proxy`), inclusive o loopback e o link-local, que o Chromium deixaria de fora. */
export const proxyFlags = (proxyUrl: string): string[] => [`--proxy-server=${proxyUrl}`, "--proxy-bypass-list=<-loopback>"];
