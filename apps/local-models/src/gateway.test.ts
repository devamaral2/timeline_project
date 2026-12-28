import { expect, it } from "vitest";
import { gatewayAddress } from "./gateway";

it("a chave só vai por HTTPS, ou para este mesmo computador", () => {
  expect(gatewayAddress("https://auth.example/qualquer")).toBe("https://auth.example");
  expect(gatewayAddress("http://localhost:3002")).toBe("http://localhost:3002");
  for (const refused of ["http://auth.example", "http://localhost.example", "ftp://localhost", "https://ana:senha@auth.example", "nada"]) {
    expect(() => gatewayAddress(refused), refused).toThrow();
  }
});
