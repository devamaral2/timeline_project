import { ScryptPasswordHasher } from "../auth-core/password/scrypt-password-hasher";
import type { AuthDatabase } from "../db/client";
import type { TestApp } from "./create-test-app";

type SignedIn = { accessToken: string };

export const TEST_PASSWORD = "Integration-password-42!";

export interface SeededPerson {
  id: string;
  email: string;
}

export interface Person extends SeededPerson {
  accessToken: string;
}

/** Uma pessoa ativa, com senha e papeis, direto no banco do teste. */
export async function seedPerson(database: AuthDatabase, label: string, roles: readonly string[] = ["member"]): Promise<SeededPerson> {
  const person = { id: `user-${label}`, email: `${label}@example.test` };
  const now = new Date();
  await database.query(
    "INSERT INTO users (id, email, name, password_hash, status, created_at, updated_at) VALUES ($1, $2, $3, $4, 'active', $5, $5)",
    [person.id, person.email, `Pessoa ${label}`, await new ScryptPasswordHasher().hash(TEST_PASSWORD), now],
  );
  for (const role of roles) await database.query("INSERT INTO user_roles (user_id, role_key) VALUES ($1, $2)", [person.id, role]);
  return person;
}

/** A sessao da pessoa pelo login de verdade. */
export async function signIn(app: Pick<TestApp, "url">, person: SeededPerson): Promise<Person> {
  const response = await fetch(`${app.url}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: person.email, password: TEST_PASSWORD }),
  });
  if (response.status !== 201) throw new Error(`login failed with ${response.status}`);
  const body: SignedIn = (await response.json()) as SignedIn;
  return { ...person, accessToken: body.accessToken };
}
